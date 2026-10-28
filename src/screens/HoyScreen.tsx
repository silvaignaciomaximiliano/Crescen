import React, { useState, useRef, useEffect } from 'react';
import { View, Text, ScrollView, StyleSheet, ActivityIndicator, RefreshControl, Animated, AppState, Platform, Linking } from 'react-native';
import { colors, radius, space } from '../theme';
import { Card } from '../ui/Card';
import { Touchable } from '../ui/Touchable';
import { fmtNum } from '../utils/format';
import { unitSuffix } from '../utils/unitSuffix';
import { companionAppFor, deviceNameFor } from '../utils/companionApp';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { useFoodLogProvider } from '../providers/FoodLogProvider';
import { useAppStorage } from '../hooks/useAppStorage';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useHealthKitShared } from '../hooks/useHealthKit';
import { useClassifyDeferred } from '../hooks/useClassifyDeferred';
import { useSubscription } from '../hooks/useSubscription';
import { useAuth } from '../hooks/useAuth';
import { useAppleSleep } from '../hooks/useAppleSleep';
import { useHealthConnectSleep } from '../hooks/useHealthConnectSleep';
import { supabase } from '../lib/supabaseClient';
import { classifyEnergyBalance, parseUserRanges } from '../domain/energyBalance/classifyEnergyBalance';
import { classifyProtein, classifyCarbs } from '../domain/nutrition/macroThresholds';
import { classifyTargetDay } from '../domain/targetMode/classifyTargetDay';
import { SyncBanner } from '../ui/SyncBanner';
import { UpdateRecommendedBanner } from '../components/UpdateRecommendedBanner';

interface Props {
  onOpenRegistrar: (addFood: any, addFoodToHistory: any, userFoods: any[]) => void;
  onOpenConfig: () => void;
  onOpenProgreso?: (section: 'calorias' | 'proteina') => void;
  onOpenPaywall?: () => void;
}

export function HoyScreen({ onOpenRegistrar, onOpenConfig, onOpenProgreso, onOpenPaywall }: Props) {
  const { profile, saveProfile } = useAppStorage();
  const { status: whoopStatus } = useWhoopAuth();
  const { metrics, loading, refreshing, lastUpdated, needsReconnect, connectionState, cycleDateKey, calorieCompleteness, originConflict, brandNotWriting, suggestedBrand, refresh } = useWearableMetrics();
  const { foods, foodsLoaded, removeFood, addFood, addFoodToHistory, getUserFoods } = useFoodLogProvider();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { source, setBrand } = useHealthKitShared();
  const [switchingBrand, setSwitchingBrand] = useState(false); // punto 6: spinner del botón "Cambiar a {marca}"
  const appleSleepData = useAppleSleep(source);
  const hcSleepData = useHealthConnectSleep(source);


  const { sub, isNutriPatient } = useSubscription();
  const { user } = useAuth();
  const { processUnclassified } = useClassifyDeferred();

  // Classify unclassified foods once per session (background, non-blocking)
  useEffect(() => { processUnclassified(); }, [processUnclassified]);

  // Sleep alert: shown when there's no evidence of sleep being recorded.
  // The alert warns that basal calorie burn during sleep hours is missing,
  // which makes the balance unreliable.
  const sleepAlert = (() => {
    // Guard 1: no wearable or no calorie data → nothing to warn about.
    if (!source || !metrics.kcalBurned) return null;
    // Guard 2: connection unhealthy → can't diagnose sleep absence.
    if (whoopStatus === 'error' || connectionState === 'disconnected' || connectionState === 'offline') return null;
    // Guard 3: sync in progress → data may arrive momentarily.
    if (loading || refreshing) return null;

    // Guard 4: check sleep evidence BY SOURCE.
    //
    // HEURISTIC: we interpret "no sleep record" as a real absence (not a read failure)
    // because Guard 1 already verified that the same connection successfully delivered
    // calorie data (kcalBurned > 0). If calories arrived, the read path worked —
    // absence of sleep is absence of data, not absence of connectivity.
    //
    // Without Guard 1, this inference doesn't hold. Anyone modifying this code
    // must preserve that dependency.
    // SOLO Whoop. Garmin/Apple/Samsung/Fitbit/Polar calculan el gasto basal de las 24h a partir
    // del perfil, esté el dispositivo puesto o no → el basal nocturno YA está en el total aunque
    // el usuario no duerma con el reloj. El aviso de "sin sueño el balance queda subestimado" era
    // FALSO para Apple/HC y agregaba fricción — removido. Whoop SÍ depende de la medición continua
    // (su ciclo es sleep-to-sleep y necesita la FC con el dispositivo puesto), y su aviso es sobre
    // OTRA cosa: sin sueño detectado el ciclo no cierra y el historial se detiene.
    if (source !== 'whoop') return null;
    // Whoop provides sleep as a percentage. null = not loaded yet, > 0 = slept.
    if (metrics.sleep === null || metrics.sleep > 0) return null;
    return '⚠ Sin registro de sueño en las últimas 2 noches. Sin sueño detectado, Whoop no cierra el ciclo y tu historial se detiene.';
  })();

  // Sync banner state (only after explicit pull-to-refresh)
  const [syncBanner, setSyncBanner] = useState<{ type: 'success' | 'error' | 'info'; time?: Date; message?: string } | null>(null);
  const handleRefresh = async () => {
    // refresh() reports whether the wearable value actually changed ('changed' /
    // 'unchanged' / 'failed') — the banner reads that directly instead of guessing
    // from a timestamp. No setTimeout: we act on the awaited result.
    // Sleep is read by a separate hook (useAppleSleep/useHealthConnectSleep) that otherwise
    // only loads once at mount — re-read it here too so pull-to-refresh refreshes sleep, not
    // just expenditure. reload() doesn't flip the hook's `loading`, so the banner won't blink
    // (and it's hidden anyway while `refreshing` is true, via the sleepAlert Guard 3).
    const sleepReload = source === 'apple' ? appleSleepData.reload : source === 'health_connect' ? hcSleepData.reload : null;
    const [result] = await Promise.all([refresh(), sleepReload?.()]);

    // 'connecting' = source chosen, first sync in flight. Not an error — don't say
    // "sin wearable". The render-level connecting banner already tells the story.
    if (connectionState === 'connecting') {
      setSyncBanner(null);
      return;
    }
    if (!source) {
      // Sin wearable por elección: NO es un fallo → banner informativo (neutro), no rojo de error.
      setSyncBanner({ type: 'info', message: 'Sin wearable conectado. Registra tus comidas y sigue tu proteína.' });
      return;
    }
    if (connectionState === 'disconnected' || needsReconnect) {
      const msg = source === 'apple'
        ? 'Permisos de Salud revocados. Revisa Ajustes > Salud > Crescen.'
        : source === 'health_connect'
          ? 'Permisos revocados. Revisa Health Connect > Crescen.'
          : 'Wearable desconectado. Reconecta desde Configuración.';
      setSyncBanner({ type: 'error', message: msg });
      return;
    }
    // Sync failed to obtain data AND we're offline → network message.
    if (result === 'failed' && connectionState === 'offline') {
      setSyncBanner({ type: 'error', message: 'Sin conexión a internet.' });
      return;
    }
    // Lectura OK pero sin gasto todavía (normal a la mañana: el reloj aún no volcó el día a
    // la plataforma de salud). NO es un fallo → banner neutro, nunca el rojo "No se pudo
    // actualizar". Compartido con Apple (iOS puede devolver 'no_data' por el mismo camino).
    if (result === 'no_data') {
      const dev = source === 'apple' ? 'Apple Salud' : deviceNameFor(profile?.wearableModel);
      setSyncBanner({ type: 'info', message: `Aún no llegan datos de hoy. Aparecerán cuando ${dev} sincronice.` });
      return;
    }
    // Decide by the actual value-change result, not by a timestamp.
    const now = new Date();
    if (result === 'changed') {
      setSyncBanner({ type: 'success', time: now, message: `Actualizado · ${now.toLocaleTimeString('es-CL', { hour: 'numeric', minute: '2-digit', hour12: true })}` });
    } else if (result === 'unchanged') {
      // Ran fine, same value — show last known time. No "sin datos" that reads like an error.
      const lastTime = lastUpdated || now;
      setSyncBanner({ type: 'success', time: lastTime, message: `Ya estabas al día · última ${lastTime.toLocaleTimeString('es-CL', { hour: 'numeric', minute: '2-digit', hour12: true })}` });
    } else {
      // 'failed' while online: the sync did not complete, so NOTHING was verified —
      // do not claim "al día". Report the failure WITHOUT asserting a cause (it may be
      // network, server, or DB — same trap as the old "revisa tu conexión").
      setSyncBanner({ type: 'error', message: 'No se pudo actualizar. Intenta de nuevo.' });
    }
  };

  // Freshness tick — recalculates sync status every 30s while visible
  const [freshnessTick, setFreshnessTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setFreshnessTick(t => t + 1), 30_000);
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setFreshnessTick(t => t + 1);
    });
    return () => { clearInterval(interval); appSub.remove(); };
  }, []);

  // Whether wearable has provided calorie data (used by syncMessage and balance display)
  const hasWearableData = (source !== null || whoopStatus === 'connected') && (metrics.kcalBurned ?? 0) > 0;
  // Partial calories: wearable only sent active (no basal). Balance would be wildly wrong.
  const isPartialCalories = calorieCompleteness === 'partial_no_basal' || calorieCompleteness === 'partial_no_active';
  // Connection lost with a frozen last value: the gasto is stale and no longer updates.
  // Same risk as partial calories — a frozen gasto makes the deficit look larger than
  // it is, which can lead to under-eating. Covers all three sources:
  //   - Whoop: dead token → whoopStatus 'error'
  //   - Apple / Health Connect: permissions revoked → connectionState 'disconnected'
  const connectionLost = connectionState === 'disconnected' || (source === 'whoop' && whoopStatus === 'error');

  // Sync status — only show message when something is wrong, NEVER during loading
  const syncMessage = (() => {
    if (connectionState === 'loading') return null; // Don't show any error during initial load
    if (connectionState === 'offline') return { text: 'Sin conexión a internet', action: false };
    if (connectionState === 'disconnected') {
      const isHealthSource = source === 'apple' || (Platform.OS === 'android' && source !== null);
      return {
        text: isHealthSource
          ? 'Los permisos de Salud fueron revocados'
          : 'Reconecta tu wearable para actualizar',
        action: true,
      };
    }
    if (connectionState === 'stale' && hasWearableData && whoopStatus !== 'error') {
      const hours = lastUpdated ? Math.floor((Date.now() - lastUpdated.getTime()) / 3600_000) : 0;
      return { text: `Tu wearable no sincroniza desde hace ${hours}h`, action: false };
    }
    return null;
  })();
  void freshnessTick;

  // Detect nutri unlink notification
  const [unlinkBanner, setUnlinkBanner] = useState<{ hasPersonalPlan: boolean } | null>(null);
  useEffect(() => {
    if (!user) return;
    supabase.from('profiles').select('nutri_unlinked_at').eq('id', user.id).single().then(({ data }) => {
      if (data?.nutri_unlinked_at) {
        const unlinkedAt = new Date(data.nutri_unlinked_at);
        const hoursSince = (Date.now() - unlinkedAt.getTime()) / 3600000;
        if (hoursSince < 72) {
          // Check if they have an active personal sub or just got a trial
          supabase.from('subscriptions').select('source, status').eq('user_id', user.id).neq('source', 'nutri').eq('status', 'active').maybeSingle().then(({ data: subData }) => {
            setUnlinkBanner({ hasPersonalPlan: !!subData });
          });
        }
      }
    });
  }, [user?.id]);

  const dismissUnlinkBanner = async () => {
    setUnlinkBanner(null);
    if (user) await supabase.from('profiles').update({ nutri_unlinked_at: null }).eq('id', user.id);
  };

  // Footer hide/show on scroll
  const footerY = useRef(new Animated.Value(0)).current;
  const lastY = useRef(0);

  const onScroll = (e: any) => {
    const y = e.nativeEvent.contentOffset.y;
    const { layoutMeasurement, contentSize } = e.nativeEvent;
    const nearBottom = y + layoutMeasurement.height >= contentSize.height - 24;
    const goingDown = y > lastY.current && y > 24;
    const hide = goingDown && !nearBottom;
    Animated.timing(footerY, {
      toValue: hide ? 120 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
    lastY.current = y;
  };

  const goal = profile?.goal ?? 'deficit';
  const protGoal = profile?.protGoal ? parseInt(profile.protGoal) : null;
  const carbGoal = profile?.carbGoal ? parseInt(profile.carbGoal) : null;
  const protRangeMin = parseInt(profile?.protRangeMin || '90');
  const protRangeMax = parseInt(profile?.protRangeMax || '100');
  const carbRangeMin = parseInt(profile?.carbRangeMin || '90');
  const carbRangeMax = parseInt(profile?.carbRangeMax || '100');

  const totalIng = foods.reduce((s, f) => s + f.kcal, 0);
  const totalProt = foods.reduce((s, f) => s + f.prot, 0);
  const totalCarb = foods.reduce((s, f) => s + f.carb, 0);
  const balance = totalIng - (metrics.kcalBurned ?? 0);
  const protPct = protGoal && protGoal > 0 ? Math.round(totalProt / protGoal * 100) : null;
  const carbPct = carbGoal && carbGoal > 0 ? Math.round(totalCarb / carbGoal * 100) : null;

  // Macro classification
  const protClass = protPct != null ? classifyProtein(protPct, protRangeMin, protRangeMax) : null;
  const carbClass = carbPct != null ? classifyCarbs(carbPct, carbRangeMin, carbRangeMax) : null;

  // Balance state — only classify when BOTH insumos are loaded AND calorie data is complete
  // AND the connection is live. A stale/partial gasto makes the balance misleading.
  // partial_no_basal underestimates by ~60%; a frozen value (lost connection) drifts
  // as the day goes on — both suppress the balance rather than show a wrong deficit.
  const dataReady = hasWearableData && foodsLoaded && !isPartialCalories && !connectionLost;
  // Display guard: if foods haven't loaded yet, show "—" for food-dependent numbers
  const showFoodNumbers = foodsLoaded;
  const rawBalancePct = dataReady ? (totalIng / (metrics.kcalBurned || 1)) * 100 : 0;

  // Classify using single source of truth
  const userRanges = parseUserRanges(profile?.balanceMin, profile?.balanceMax);
  const balanceResult = dataReady && userRanges
    ? classifyEnergyBalance(rawBalancePct, userRanges)
    : null;

  const balancePct = balanceResult?.displayPercent ?? (hasWearableData ? Math.round(rawBalancePct) : 0);
  const balanceInGoal = balanceResult
    ? (goal === 'deficit'
        ? balanceResult.zone === 'deficit'
        : goal === 'super'
          ? balanceResult.zone === 'surplus'
          : balanceResult.zone === 'maintenance')
    : null;

  const balanceColor = balanceInGoal === null ? colors.textMuted : balanceInGoal ? colors.ok : colors.warn;
  const balanceLabel = balanceInGoal === null
    ? '—'      // neutral skeleton: no data yet (loading) or no wearable
    : balanceInGoal
      ? 'EN OBJETIVO'
      : 'FUERA DE RANGO';
  const balanceSub = (() => {
    if (!balanceResult) return '';
    const { zone } = balanceResult;
    if (goal === 'deficit') {
      if (zone === 'deficit') return 'Dentro de tu rango de déficit objetivo.';
      if (zone === 'below_range') return 'Déficit más agresivo que tu objetivo.';
      return 'Comiste por encima de tu rango de déficit.';
    }
    if (goal === 'super') {
      if (zone === 'surplus') return 'Dentro de tu rango de superávit objetivo.';
      return 'Por debajo de tu objetivo de superávit.';
    }
    // manten
    if (zone === 'maintenance') return 'Dentro de tu rango de mantención.';
    if (zone === 'below_range' || zone === 'deficit') return 'Por debajo de tu rango de mantención.';
    return 'Por encima de tu rango de mantención.';
  })();
  const protColor = protClass ? (protClass.status === 'in_goal' || protClass.status === 'above' ? colors.ok : protClass.status === 'low' ? colors.warn : colors.alert) : colors.textFaint;
  const carbColor = carbClass ? (carbClass.status === 'in_goal' ? colors.ok : carbClass.status === 'above' ? colors.warn : carbClass.status === 'low' ? colors.warn : colors.alert) : colors.textFaint;

  // ─── MODO OBJETIVO (sin wearable) ──────────────────────────────────────────
  // trackingMode='target': no hay gasto; se sigue un OBJETIVO de calorías. Reemplaza el bloque de
  // balance por "Te quedan X / En objetivo / Sobre tu objetivo". Whoop/Apple/HC NO entran acá
  // (trackingMode queda 'wearable' con wearable conectado).
  const isTargetMode = profile?.trackingMode === 'target';
  const caloricTarget = profile?.caloricTarget ? parseInt(profile.caloricTarget) : null;
  const targetRangeMin = profile?.targetRangeMin ? parseInt(profile.targetRangeMin) : 90;
  const targetRangeMax = profile?.targetRangeMax ? parseInt(profile.targetRangeMax) : 110;
  const targetResult = (isTargetMode && caloricTarget && foodsLoaded)
    ? classifyTargetDay(totalIng, caloricTarget, targetRangeMin, targetRangeMax)
    : null;
  // Textos HOY (día en curso): por debajo del rango = neutro "Te quedan X" (aún no cerró el día;
  // "Bajo tu objetivo" se reserva para Progreso en días cerrados). En rango = "En objetivo".
  // Sobre = "Sobre tu objetivo · Te pasaste por X".
  const targetRemaining = caloricTarget != null ? Math.max(0, caloricTarget - totalIng) : 0;
  const targetOverBy = caloricTarget != null ? Math.max(0, totalIng - caloricTarget) : 0;

  const dateStr = (() => {
    const d = new Date();
    const days = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`;
  })();

  if (loading && !lastUpdated) {
    return (
      <View style={[s.container, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.brand} size="large" />
        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 10 }}>Cargando...</Text>
      </View>
    );
  }

  return (
    <View style={s.container}>
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.brand} />}
      >
        {/* Header */}
        {syncBanner && <SyncBanner type={syncBanner.type} syncTime={syncBanner.time} message={syncBanner.message} onDismiss={() => setSyncBanner(null)} />}
        <UpdateRecommendedBanner />
        <View style={s.header}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
            <Text style={s.headerTitle}>Hoy</Text>
            <Text style={s.headerDate}>{dateStr}</Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Touchable style={s.configBtn} onPress={() => Linking.openURL('https://crescen.app/ayuda')}>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textMuted }}>?</Text>
            </Touchable>
            <Touchable style={s.configBtn} onPress={onOpenConfig}>
              <View style={s.configIcon} />
            </Touchable>
          </View>
        </View>

        {/* Banner conectando. DOS variantes:
            · brandNotWriting (HC): conectado + permisos OK, pero el primer sync ya corrió y la marca
              elegida NO escribió nada en Health Connect → NO "preparando datos"; avisar que abra la
              app de su marca y active la sync. Ámbar (a revisar, no error ni info tranquilizadora).
              Antes la cuenta nueva quedaba atascada en 'connecting' sin llegar nunca al mensaje
              correcto (ese vivía en 'no_data', inalcanzable sin lastUpdated). brandNotWriting solo es
              true DESPUÉS del diagnóstico del sync → respeta "no acusar antes del primer sync".
            · resto: primer sync en curso, dato puede llegar (neutro, azul). No nombra la marca
              (aplica a Whoop/Apple/HC). */}
        {/* Banner ámbar brandNotWriting — ahora en 'connecting' Y 'no_data'. Con la rama no_data
            nueva (item 2), un usuario HC cuya marca no escribe ya NO queda en 'connecting' sino en
            'no_data' (su primer sync completó con 0 kcal). El banner debe seguir apareciendo, así que
            se gatea por brandNotWriting en AMBOS estados. El balance-card de no_data ya NO repite el
            texto brandNotWriting (se removió su rama) para no duplicar el ámbar — este banner es su
            único hogar. brandNotWriting es HC-only (Whoop/Apple nunca lo setean). */}
        {brandNotWriting && (connectionState === 'connecting' || connectionState === 'no_data') && (() => {
          const chosenDev = deviceNameFor(profile?.wearableModel);
          // PUNTO 6: si otra marca HABILITADA sí escribió, ofrecer cambiar a ella. El cambio escribe
          // wearable_model + brand y relanza el sync con refresh() (spinner), SIN re-pedir permisos
          // (HC ya está concedido). Si no hay sugerencia, el aviso actual (sin botón).
          if (suggestedBrand) {
            const detectedDev = deviceNameFor(suggestedBrand);
            return (
              <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 14, padding: 14, marginBottom: 14 }}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.warn }}>{`No llegan datos de ${chosenDev}, pero sí de ${detectedDev}.`}</Text>
                <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 4 }}>{`¿Usas ${detectedDev}?`}</Text>
                <Touchable
                  disabled={switchingBrand}
                  onPress={async () => {
                    if (switchingBrand) return;
                    setSwitchingBrand(true);
                    try {
                      setBrand(suggestedBrand);                 // label activo consistente
                      if (profile) await saveProfile({ ...profile, wearableModel: suggestedBrand }); // DB + cache; NO toca source ni permisos
                      await refresh();                          // relanzar sync con la marca nueva (spinner)
                    } finally { setSwitchingBrand(false); }
                  }}
                  style={{ marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  {switchingBrand && <ActivityIndicator size="small" color={colors.brandBlue} />}
                  <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue }}>{`Cambiar a ${detectedDev}`}</Text>
                </Touchable>
              </View>
            );
          }
          // Sin sugerencia: aviso actual, personalizado por marca (companionAppFor/deviceNameFor).
          return (
            <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 14, padding: 14, marginBottom: 14 }}>
              <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.warn }}>{`Conectado, pero no llegan datos de ${chosenDev}`}</Text>
              <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 4 }}>{`Abre ${companionAppFor(profile?.wearableModel)} y activa la sincronización con Health Connect. Sin esos datos no podemos calcular tu balance.`}</Text>
            </View>
          );
        })()}

        {/* Banner azul "Preparando" — SOLO primer sync en curso sin brandNotWriting. No nombra la
            marca (aplica a Whoop/Apple/HC). */}
        {connectionState === 'connecting' && !brandNotWriting && (
          <View style={{ backgroundColor: 'rgba(46,123,232,0.08)', borderWidth: 1, borderColor: 'rgba(46,123,232,0.25)', borderRadius: 14, padding: 14, marginBottom: 14 }}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue }}>Conectando con tu wearable</Text>
            <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 4 }}>Preparando tus datos. Puede tardar unos minutos la primera vez.</Text>
          </View>
        )}

        {/* Banner reconexión — gated by source */}
        {(needsReconnect || (source === 'whoop' && whoopStatus === 'error')) && (
          <View style={s.reconnectBanner}>
            <Text style={s.reconnectTitle}>Conexión expirada</Text>
            <Text style={s.reconnectSub}>
              {source === 'whoop'
                ? 'Ve a Configuración para reconectar tu Whoop.'
                : 'Revisa la conexión de tu wearable en Configuración.'}
            </Text>
          </View>
        )}

        {/* Banner desvinculación nutri */}
        {unlinkBanner && (
          <Touchable style={{ backgroundColor: 'rgba(46,123,232,0.08)', borderWidth: 1, borderColor: 'rgba(46,123,232,0.25)', borderRadius: 14, padding: 14, marginBottom: 14 }} onPress={dismissUnlinkBanner}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue }}>
              Tu nutricionista te desvinculó
            </Text>
            <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 4 }}>
              {unlinkBanner.hasPersonalPlan
                ? 'Tu plan personal fue reactivado. Seguís con acceso completo.'
                : 'Se inició un trial de 7 días para que sigas usando la app.'}
            </Text>
            <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 11, color: colors.textFaint, marginTop: 6 }}>Toca para cerrar</Text>
          </Touchable>
        )}

        {/* Banner trial expira pronto — solo si quedan 2 días o menos */}
        {sub.status === 'trial' && sub.daysLeft <= 2 && sub.daysLeft > 0 && (
          <Touchable style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 14, padding: 14, marginBottom: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }} onPress={onOpenPaywall}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: '#F5A524' }}>Tu trial termina en {sub.daysLeft} día{sub.daysLeft > 1 ? 's' : ''}</Text>
              <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 2 }}>Ver planes →</Text>
            </View>
          </Touchable>
        )}

        {/* ─── MODO OBJETIVO: card de objetivo de calorías (reemplaza el balance) ─── */}
        {isTargetMode && (() => {
          // Color/label por zona. HOY: por debajo = NEUTRO ("Te quedan X"), nunca "Bajo tu objetivo"
          // (eso es de Progreso, día cerrado). En objetivo = verde. Sobre = ámbar.
          const zone = targetResult?.zone ?? null;
          const inGoal = zone === 'in_goal';
          const over = zone === 'over';
          const cardColor = inGoal ? colors.ok : over ? colors.warn : colors.textMuted;
          const cardBorder = inGoal ? 'rgba(47,191,113,0.28)' : over ? 'rgba(245,165,36,0.28)' : colors.border;
          return (
            <Touchable onPress={() => onOpenProgreso?.('calorias')} style={[s.balanceCard, { borderColor: cardBorder }]}>
              {!caloricTarget ? (
                // Sin objetivo definido todavía (modo target recién activado): guiar a definirlo.
                <>
                  <Text style={[s.balanceLabel, s.cMuted]}>OBJETIVO DE CALORÍAS</Text>
                  <Text style={{ fontSize: 13, color: colors.textMuted, marginTop: 8, marginBottom: 4, fontFamily: 'Inter' }}>Define tu objetivo de calorías para empezar a seguirlo.</Text>
                  <Touchable onPress={onOpenConfig}><Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Definir objetivo →</Text></Touchable>
                </>
              ) : !showFoodNumbers ? (
                <Text style={[s.balanceLabel, s.cMuted]}>—</Text>
              ) : totalIng === 0 ? (
                // Sin comidas registradas aún.
                <>
                  <Text style={[s.balanceLabel, s.cMuted]}>TU OBJETIVO · {fmtNum(caloricTarget)} kcal</Text>
                  <Text style={{ fontSize: 13, color: colors.textMuted, marginTop: 8, fontFamily: 'Inter' }}>Registra tus comidas para seguir tu objetivo</Text>
                </>
              ) : over ? (
                <>
                  <Text style={[s.balanceLabel, s.cWarn]}>SOBRE TU OBJETIVO</Text>
                  <View style={s.balanceRow}>
                    <Text style={[s.balanceNum, s.cWarn]}>+{fmtNum(targetOverBy)}</Text>
                    <Text style={s.balanceUnit}>kcal</Text>
                  </View>
                  <Text style={[s.balanceSub, { color: cardColor }]}>Te pasaste por {fmtNum(targetOverBy)} kcal de tu objetivo.</Text>
                </>
              ) : inGoal && caloricTarget != null && totalIng > caloricTarget ? (
                // AJUSTE 1: en objetivo PERO ya pasó el 100% (tramo 100%→máx del rango). No mostrar
                // "kcal restantes" (sería negativo). Sigue EN OBJETIVO (dentro del rango) pero el
                // dato honesto es cuánto se pasó del objetivo. Verde (está en rango).
                <>
                  <Text style={[s.balanceLabel, s.cOk]}>EN OBJETIVO</Text>
                  <View style={s.balanceRow}>
                    <Text style={[s.balanceNum, s.cOk]}>+{fmtNum(targetOverBy)}</Text>
                    <Text style={s.balanceUnit}>kcal</Text>
                  </View>
                  <Text style={[s.balanceSub, { color: cardColor }]}>Te pasaste por {fmtNum(targetOverBy)} kcal · sigues dentro de tu rango.</Text>
                </>
              ) : inGoal ? (
                <>
                  <Text style={[s.balanceLabel, s.cOk]}>EN OBJETIVO</Text>
                  <View style={s.balanceRow}>
                    <Text style={[s.balanceNum, s.cOk]}>{fmtNum(targetRemaining)}</Text>
                    <Text style={s.balanceUnit}>kcal restantes</Text>
                  </View>
                  <Text style={[s.balanceSub, { color: cardColor }]}>Vas en objetivo · {fmtNum(totalIng)} de {fmtNum(caloricTarget)} kcal.</Text>
                </>
              ) : (
                // Por debajo del rango DURANTE el día → NEUTRO (aún puede comer). "Te quedan X".
                <>
                  <Text style={[s.balanceLabel, s.cMuted]}>TE QUEDAN</Text>
                  <View style={s.balanceRow}>
                    <Text style={[s.balanceNum, s.cMuted]}>{fmtNum(targetRemaining)}</Text>
                    <Text style={s.balanceUnit}>kcal de tu objetivo</Text>
                  </View>
                  <Text style={[s.balanceSub, s.cMuted]}>{fmtNum(totalIng)} de {fmtNum(caloricTarget)} kcal hoy.</Text>
                </>
              )}
            </Touchable>
          );
        })()}

        {/* BALANCE hero — solo modo wearable (con gasto). Oculto en modo objetivo. */}
        {!isTargetMode && (
        <Touchable onPress={() => onOpenProgreso?.('calorias')} style={[s.balanceCard, { borderColor: balanceInGoal === null ? colors.border : balanceInGoal ? 'rgba(47,191,113,0.28)' : 'rgba(245,165,36,0.28)' }]}>
          <Text style={[s.balanceLabel, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{balanceLabel}</Text>
          <View style={s.balanceRow}>
            <Text style={[s.balanceNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>
              {dataReady ? `${balance < 0 ? '−' : '+'}${fmtNum(Math.abs(balance))}` : '—'}
            </Text>
            {dataReady && <Text style={s.balanceUnit}>kcal hoy</Text>}
          </View>
          {balanceSub ? <Text style={[s.balanceSub, { borderBottomWidth: 1, borderBottomColor: balanceInGoal ? 'rgba(47,191,113,0.15)' : 'rgba(245,165,36,0.15)', paddingBottom: 10 }]}>{balanceSub}</Text> : null}
          {/* "Sin wearable" solo si NO hay dato de gasto. Si kcalBurned>0, el dato vino de un
              wearable conectado → nunca afirmar "sin wearable" aunque source/whoopStatus estén
              cargando todavía (ventana de race en cuenta nueva). Un usuario sin wearable real
              tiene kcalBurned 0/undefined → el copy sí aparece (no oculta el caso legítimo). */}
          {/* 'none' = usuario sin wearable por elección: mostrar SIEMPRE el copy que explica el "—"
              y qué hacer (antes lo tragaba el 'loading' permanente). El resto de la condición cubre
              los otros casos sin dato (sin afirmar "sin wearable" durante loading/connecting/no_data). */}
          {/* PUNTO 5: usuario sin wearable (source null, modo wearable). En vez de solo "Conecta tu
              wearable…", ofrecer ALTERNATIVA: definir un objetivo de calorías (activa el modo). El
              botón setea trackingMode='target' y abre Config para definir el número. Conectar un
              wearable sigue disponible desde Config/selector. Whoop/Apple/HC no entran (tienen dato
              o source resuelto). */}
          {(connectionState === 'none' || (!hasWearableData && !((metrics.kcalBurned ?? 0) > 0) && connectionState !== 'no_data' && connectionState !== 'loading' && connectionState !== 'connecting')) && (
            <View style={{ marginBottom: 14 }}>
              <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', lineHeight: 19 }}>Conecta tu wearable para ver el balance, o define un objetivo de calorías para seguirlo sin wearable.</Text>
              <Touchable
                onPress={async () => {
                  if (profile) await saveProfile({ ...profile, trackingMode: 'target' });
                  onOpenConfig?.();
                }}
                style={{ marginTop: 8 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Define tu objetivo de calorías →</Text>
              </Touchable>
            </View>
          )}
          {connectionState === 'no_data' && (
            source === 'whoop' ? (
              // Whoop: 'no_data' here means the cycle isn't scored yet (PENDING_SCORE),
              // NOT a permissions/config problem. It's the normal morning state until
              // Whoop finishes processing the day. Neutral tone, no "fix it" link — there's
              // nothing to fix. (Apple/HC keep the permissions copy below, where it applies.)
              <View style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', lineHeight: 19 }}>
                  Whoop aún no procesó tu ciclo de hoy. Tus calorías aparecen cuando termine de calcularlo, normalmente en la mañana.
                </Text>
              </View>
            ) : source === 'apple' ? (
              // Apple: 'no_data' here is the normal morning state — HealthKit hasn't recorded
              // today's expenditure yet. Neutral tone like Whoop's: nothing to fix, the data
              // arrives when the watch syncs. No "revisá/solucionalo", no Huawei (iPhone).
              <View style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', lineHeight: 19 }}>
                  Apple Salud todavía no registró tu gasto de hoy. Aparece cuando tu Apple Watch u otro dispositivo sincronice con la app Salud, normalmente durante la mañana.
                </Text>
              </View>
            ) : (
              // Health Connect NEUTRAL copy. El caso brandNotWriting (la marca no escribe hace
              // días) YA lo cubre el BANNER ámbar de arriba (gateado por brandNotWriting en
              // connecting+no_data) — NO se repite acá para no duplicar el ámbar. Esta rama es el
              // texto neutro del balance-card para el no_data normal (conectado, sync OK, sin gasto
              // de hoy todavía). El genuinamente incompleto (active sin basal — Huawei) lo cubre el
              // banner parcial (isPartialCalories).
              // PUNTO 3: si hay SUGERENCIA de marca (banner "¿Usas {X}?" arriba), NO mostrar el
              // texto "abre {companionApp} y revisa la sincronización" — contradice la sugerencia
              // (le pide revisar la marca que justamente NO está escribiendo). Solo guiones: el
              // número de balance ya muestra "—" y el banner de sugerencia lleva la acción.
              suggestedBrand ? null : (
                <View style={{ marginBottom: 14 }}>
                  <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', lineHeight: 19 }}>
                    {/* B2: personalizado por marca. {dispositivo} (deviceNameFor) + {companionApp}
                        (companionAppFor). Cubre los dos casos indistinguibles: ya sincroniza y aún no
                        hay dato de hoy (1a frase, neutra), y nunca activó la sync (2a, orienta). */}
                    {`Tu gasto de hoy aparece cuando ${deviceNameFor(profile?.wearableModel)} sincronice con Health Connect. Si no aparece, abre ${companionAppFor(profile?.wearableModel)} y revisa que la sincronización esté activada.`}
                  </Text>
                </View>
              )
            )
          )}
          {connectionState === 'origin_conflict' && originConflict && (
            <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 10, padding: 11, marginBottom: 12 }}>
              <Text style={{ fontSize: 12, color: colors.warn, fontFamily: 'Inter', lineHeight: 17 }}>
                Hay más de una app enviando calorías. Selecciona cuál es tu wearable para ver el balance.
              </Text>
              <Touchable onPress={onOpenConfig} style={{ marginTop: 6 }}>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brandBlue, fontFamily: 'Inter' }}>Seleccionar fuente</Text>
              </Touchable>
            </View>
          )}
          {hasWearableData && isPartialCalories && (
            <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 10, padding: 11, marginBottom: 12 }}>
              <Text style={{ fontSize: 12, color: colors.warn, fontFamily: 'Inter', lineHeight: 17 }}>
                {/* Two partial states, opposite in meaning — must not share copy:
                    · partial_no_basal → has activity, missing resting burn. Underestimates.
                    · partial_no_active → has REAL basal (aggregated, not estimated), no activity yet.
                    "Otro wearable" is a generic picker label → fall back to "wearable". */}
                {(() => {
                  // B2: {dispositivo} = deviceNameFor(marca). companionApp solo se usa en HC.
                  const dev = deviceNameFor(profile?.wearableModel);
                  if (calorieCompleteness === 'partial_no_active') {
                    // Basal is a measured aggregate now — do NOT say "estimated".
                    return `Por ahora solo tenemos tu gasto en reposo; ${dev} todavía no registró actividad hoy. El balance se calcula cuando lleguen ambos.`;
                  }
                  return source === 'apple'
                    ? `${dev} solo envía las calorías de actividad, no el gasto en reposo. El balance no se puede calcular sin ambos. Revisa en la app de tu dispositivo que la sincronización con Apple Salud esté completa.`
                    : `${dev} solo envía las calorías de actividad, no el gasto en reposo. El balance no se puede calcular sin ambos. Abre ${companionAppFor(profile?.wearableModel)} y revisa que la sincronización con Health Connect esté completa.`;
                })()}
              </Text>
            </View>
          )}
          {hasWearableData && connectionLost && !isPartialCalories && (
            <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 10, padding: 11, marginBottom: 12 }}>
              <Text style={{ fontSize: 12, color: colors.warn, fontFamily: 'Inter', lineHeight: 17 }}>
                {source === 'whoop'
                  ? 'La conexión con Whoop se perdió. El gasto que ves quedó congelado en la última sincronización y no se actualiza, así que no calculamos el balance. Reconecta desde Configuración.'
                  : 'La conexión con tu wearable se perdió. El gasto que ves quedó congelado en la última sincronización y no se actualiza, así que no calculamos el balance. Revisa la conexión en Configuración.'}
              </Text>
            </View>
          )}
          <View style={s.equation}>
            <View style={s.eqItem}>
              {/* Hide the number when the expenditure is partial (only basal, or only active):
                  without both components it isn't a usable gasto — a basal-only value even GROWS
                  through the day without the user moving. Show '—', same as the balance already
                  does (dataReady is false when partial). The banner above explains what's missing.
                  Label stays GASTO: naming the component (REPOSO/ACTIVIDAD) of a number we chose
                  NOT to show would contradict hiding it. Complete case is unaffected
                  (isPartialCalories is false → number shows as before). */}
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{hasWearableData && !isPartialCalories ? fmtNum(metrics.kcalBurned ?? 0) : '—'}</Text>
              <Text style={s.eqLabel}>GASTO</Text>
            </View>
            <Text style={s.eqOp}>−</Text>
            <View style={s.eqItem}>
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{showFoodNumbers ? fmtNum(totalIng) : '—'}</Text>
              <Text style={s.eqLabel}>COMIDAS</Text>
            </View>
            <Text style={s.eqOp}>=</Text>
            <View style={[s.eqItem, { alignItems: 'flex-end' }]}>
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>
                {dataReady ? `${balance < 0 ? '−' : '+'}${fmtNum(Math.abs(balance))}` : '—'}
              </Text>
              <Text style={s.eqLabel}>BALANCE</Text>
            </View>
          </View>
          {/* Sync status — only when something is wrong */}
          {syncMessage && hasWearableData && (
            <Touchable onPress={syncMessage.action ? onOpenConfig : undefined} style={{ marginTop: 12 }}>
              <Text style={{ fontSize: 11, color: colors.warn, fontFamily: 'Inter', textAlign: 'center' }}>
                {syncMessage.text}{syncMessage.action ? ' →' : ''}
              </Text>
            </Touchable>
          )}
        </Touchable>
        )}

        {/* Macros — single card containing all macros with separators */}
        <Touchable onPress={() => onOpenProgreso?.('proteina')}>
        <Card style={s.macrosCard}>
          {/* Proteína */}
          <View>
            <View style={s.macroTopRow}>
              <View style={s.macroLeftGroup}>
                <Text style={s.macroLabel} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.2}>PROTEÍNA</Text>
                {showFoodNumbers && protClass && (
                  <View style={[s.macroBadge, { backgroundColor: `${protColor}22` }]}>
                    <Text style={[s.macroBadgeText, { color: protColor }]} maxFontSizeMultiplier={1.2}>{protClass.label.toUpperCase()}</Text>
                  </View>
                )}
              </View>
              <View style={s.macroRight}>
                {protGoal ? (
                  <>
                    <Text style={s.macroVal} maxFontSizeMultiplier={1.2}>{showFoodNumbers ? fmtNum(totalProt) : '—'}</Text>
                    <Text style={s.macroDenom} maxFontSizeMultiplier={1.2}> / {fmtNum(protGoal)} g</Text>
                  </>
                ) : (
                  <Text style={[s.macroVal, { color: colors.textFaint }]} maxFontSizeMultiplier={1.2}>{showFoodNumbers ? fmtNum(totalProt) : '—'} g</Text>
                )}
              </View>
            </View>
            <View style={s.macroBar}>
              <View style={[s.macroBarFill, { width: protGoal && showFoodNumbers && protPct != null ? `${Math.min(protPct, 100)}%` : '0%', backgroundColor: showFoodNumbers ? protColor : colors.textFaint }]} />
            </View>
          </View>

          {/* Separator */}
          <View style={s.macroSep} />

          {/* Carbohidratos */}
          <View>
            <View style={s.macroTopRow}>
              <View style={s.macroLeftGroup}>
                <Text style={s.macroLabel} numberOfLines={1} ellipsizeMode="tail" maxFontSizeMultiplier={1.2}>CARBOHIDRATOS</Text>
                {carbGoal && carbGoal > 0 && showFoodNumbers && carbClass && (
                  <View style={[s.macroBadge, { backgroundColor: `${carbColor}22` }]}>
                    <Text style={[s.macroBadgeText, { color: carbColor }]} maxFontSizeMultiplier={1.2}>{carbClass.label.toUpperCase()}</Text>
                  </View>
                )}
              </View>
              <View style={s.macroRight}>
                {carbGoal && carbGoal > 0 ? (
                  <>
                    <Text style={s.macroVal} maxFontSizeMultiplier={1.2}>{showFoodNumbers ? fmtNum(totalCarb) : '—'}</Text>
                    <Text style={s.macroDenom} maxFontSizeMultiplier={1.2}> / {fmtNum(carbGoal)} g</Text>
                  </>
                ) : (
                  <>
                    <Text style={[s.macroVal, { color: colors.textFaint }]} maxFontSizeMultiplier={1.2}>{showFoodNumbers ? `${fmtNum(totalCarb)}` : '—'} g</Text>
                    <Text style={[s.macroDenom, { color: colors.textMuted }]} maxFontSizeMultiplier={1.2}> · sin objetivo</Text>
                  </>
                )}
              </View>
            </View>
            <View style={s.macroBar}>
              <View style={[s.macroBarFill, { width: carbGoal && carbGoal > 0 && showFoodNumbers && carbPct != null ? `${Math.min(carbPct, 100)}%` : '0%', backgroundColor: showFoodNumbers ? carbColor : colors.textFaint }]} />
            </View>
          </View>
        </Card>
        </Touchable>

        {/* Sleep alert: 2 consecutive nights without sleep data */}
        {sleepAlert && (
          <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 12, padding: 12 }}>
            <Text style={{ fontSize: 12, color: colors.warn, fontFamily: 'Inter', lineHeight: 18 }}>{sleepAlert}</Text>
          </View>
        )}

        {/* Registro del día */}
        {foods.length > 0 && (
          <View>
            <Text style={[s.sectionLabel, { marginBottom: 10 }]}>REGISTRO DEL DÍA · {foods.length} COMIDA{foods.length !== 1 ? 'S' : ''}</Text>
            {foods.map(food => {
              const parts = food.name.split(' · ');
              const isGrouped = food.subItems && food.subItems.length > 0;
              // Format: "{subtipo} · {preparacion} · {gramos}g" or "{subtipo} · {gramos}g"
              const displayName = parts[0] || food.name;
              // Detect prep vs grams: a segment matching /^\d+\s*g$/i is grams, not a preparation
              const prep = parts.length >= 2 && parts[1] !== 'Estándar' && !/^\d+\s*g$/i.test(parts[1]) ? parts[1] : null;
              const portions = food.grPerServing > 0 && parts.length >= 3 ? Math.round(food.grPerServing / (parseInt(parts[2]) || food.grPerServing) * 10) / 10 : 1;
              const isExpanded = expandedId === food.id;
              const hasMultiServ = food.servings > 1;
              return (
                <Touchable key={food.id} style={s.foodRow} onPress={() => setExpandedId(isExpanded ? null : food.id)}>
                  <View style={s.foodDot} />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={s.foodName}>{displayName}</Text>
                      <Text style={{ fontSize: 12, color: '#565E6E' }}>{isExpanded ? '▾' : '▸'}</Text>
                    </View>
                    {/* Collapsed info — hidden when expanded to avoid duplicating protein */}
                    {!isExpanded && (isGrouped ? (
                      <Text style={s.foodMeta}>{food.subItems!.length} alimentos · {fmtNum(food.kcal)} kcal · {fmtNum(food.prot)}g prot</Text>
                    ) : (
                      <Text style={s.foodMeta}>{hasMultiServ ? `${food.servings} porc · ` : ''}{fmtNum(food.kcal)} kcal · {fmtNum(food.prot)}g prot</Text>
                    ))}
                    {/* Expanded detail */}
                    {isExpanded && hasMultiServ && !isGrouped && (
                      <View style={{ marginTop: 6 }}>
                        <Text style={s.foodSub}>{food.servings} porciones · {unitSuffix(Math.round(food.grPerServing / food.servings), food.unit)} c/u · {fmtNum(Math.round(food.kcal / food.servings))} kcal/porción</Text>
                      </View>
                    )}
                    {isExpanded && !isGrouped && !hasMultiServ && (() => {
                      // Derivar porciones del tamaño guardado (portion_size_g). Solo se muestra
                      // cuando el cociente da más de 1 (redondeado a 0.1). Con 1 porción o sin el
                      // dato NO se muestra la línea (forzar "1 porción" sería ruido). Todo pasa por
                      // unitSuffix para respetar g/ml. Las filas viejas quedan con portionSizeG null.
                      const psize = food.portionSizeG;
                      const portionCount = psize && psize > 0 ? Math.round(food.grPerServing / psize * 10) / 10 : 1;
                      const showPortions = psize != null && psize > 0 && portionCount > 1;
                      return (
                        <View style={{ marginTop: 6 }}>
                          {showPortions && (
                            <Text style={s.foodSub}>{fmtNum(portionCount)} porciones · {unitSuffix(psize!, food.unit)} c/u · {unitSuffix(food.grPerServing, food.unit)} total</Text>
                          )}
                          <Text style={s.foodSub}>{unitSuffix(food.grPerServing, food.unit)} · P:{fmtNum(food.prot)}g · C:{fmtNum(food.carb)}g · G:{fmtNum(food.fat)}g</Text>
                          {prep && <Text style={s.foodSub}>Preparación: {prep}</Text>}
                        </View>
                      );
                    })()}
                    {isExpanded && isGrouped && food.subItems && (
                      <View style={{ marginTop: 8, gap: 6 }}>
                        {food.subItems.map((sub, idx) => {
                          const subParts = sub.name.split(' · ');
                          const subName = subParts[0] || sub.name;
                          const subPrep = subParts.length >= 2 && subParts[1] !== 'Estándar' ? subParts[1] : null;
                          return (
                            <View key={idx} style={{ paddingLeft: 4 }}>
                              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textPrimary }}>{subName}</Text>
                              <Text style={s.foodSub}>{fmtNum(sub.gr)}g · {fmtNum(sub.kcal)} kcal · {fmtNum(sub.prot)}g prot</Text>
                              {subPrep && <Text style={s.foodSub}>Preparación: {subPrep}</Text>}
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                  <Touchable onPress={() => removeFood(food.id)} hitSlop={8}>
                    <Text style={s.foodDel}>✕</Text>
                  </Touchable>
                </Touchable>
              );
            })}
          </View>
        )}

        {foods.length === 0 && (
          <View style={{ alignItems: 'center', paddingVertical: 24, gap: 8 }}>
            <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter' }}>Toca + para registrar tu primera comida del día</Text>
            {/* Caloric context. MODO OBJETIVO: explica el rango % SOBRE EL OBJETIVO con los valores
                reales del usuario (no sobre el gasto — no hay gasto). MODO WEARABLE: el texto de
                siempre (rango sobre el gasto). */}
            {isTargetMode && caloricTarget ? (
              <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter', textAlign: 'center', lineHeight: 18, paddingHorizontal: 12 }}>
                {`Un día queda en objetivo si comes entre el ${targetRangeMin}% y el ${targetRangeMax}% de tu objetivo (${fmtNum(Math.round(caloricTarget * targetRangeMin / 100))}–${fmtNum(Math.round(caloricTarget * targetRangeMax / 100))} kcal).`}
              </Text>
            ) : !isTargetMode ? (
              <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter', textAlign: 'center', lineHeight: 18, paddingHorizontal: 12 }}>
                Tu rango define cuánto comer respecto a tu gasto. Ejemplo: si gastas 2.000 kcal y tu rango es 70–90%, tu objetivo queda entre 1.400 y 1.800 kcal.
              </Text>
            ) : null}
            {!isNutriPatient && !profile?.goalsCustomized && protGoal && (
              <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter', textAlign: 'center', lineHeight: 18, paddingHorizontal: 12 }}>
                Objetivo de proteína: {protGoal} g — {profile?.weight ? (parseInt(String(protGoal)) / parseFloat(profile.weight)).toFixed(1) : '2.0'} g/kg según tu peso.{'\n'}Define tu objetivo de carbohidratos en Configuración.
              </Text>
            )}
            {/* Cierre del día: solo Whoop (usa fin de sueño, no medianoche). Apple/HC usan día
                calendario → gateado por source, NO por plataforma. Permanente, sin dismiss. */}
            {source === 'whoop' && (
              <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter', textAlign: 'center', lineHeight: 18, paddingHorizontal: 12 }}>
                El día se cierra cuando Whoop detecta el fin de tu sueño, no a las 00:00.
              </Text>
            )}
          </View>
        )}

        <View style={{ height: 12 }} />
      </ScrollView>

      {/* Footer CTA — always visible */}
      <View>
        <View style={s.footerWrap}>
          <Touchable style={s.cta} onPress={() => onOpenRegistrar(addFood, addFoodToHistory, getUserFoods())}>
            <Text style={s.ctaPlus}>+</Text>
            <Text style={s.ctaText}>Registrar</Text>
          </Touchable>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  scroll: { flex: 1 },
  content: { padding: space.md, gap: 8, paddingBottom: 12 },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4, paddingBottom: 6 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4 },
  headerDate: { fontSize: 12, color: colors.textFaint, fontFamily: 'JetBrains Mono' },
  configBtn: { width: 40, height: 40, borderRadius: 12, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  configIcon: { width: 14, height: 14, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted },

  // Reconnect
  reconnectBanner: { backgroundColor: 'rgba(226,35,26,0.1)', borderWidth: 1, borderColor: 'rgba(226,35,26,0.3)', borderRadius: radius.card, padding: 14 },
  reconnectTitle: { fontSize: 13, fontWeight: '600', color: colors.alert, marginBottom: 4 },
  reconnectSub: { fontSize: 12, color: colors.textSecondary },

  // Balance
  balanceCard: { borderRadius: 18, padding: 14, borderWidth: 1, backgroundColor: colors.bgCard },
  balanceLabel: { fontSize: 11, letterSpacing: 0.8, fontFamily: 'JetBrains Mono', fontWeight: '700', marginBottom: 8 },
  balanceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 10 },
  balanceNum: { fontSize: 36, fontFamily: 'JetBrains Mono', fontWeight: '700', lineHeight: 42 },
  balanceUnit: { fontSize: 14, color: colors.textMuted },
  balanceSub: { fontSize: 12, color: colors.textMuted, marginBottom: 10 },

  // Equation
  equation: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  eqItem: {},
  eqNum: { fontSize: 19, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  eqLabel: { fontSize: 9, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '400', letterSpacing: 0.5, marginTop: 2 },
  eqOp: { fontSize: 15, color: colors.textFaint },

  // Macros card (single container, separator between macros)
  macrosCard: { padding: 14 },
  macroTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  macroLeftGroup: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  macroLabel: { fontSize: 9, letterSpacing: 0.6, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase' },
  macroBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  macroBadgeText: { fontSize: 8, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 0.3 },
  macroBar: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden', width: '100%' },
  macroBarFill: { height: '100%', borderRadius: 3 },
  macroRight: { flexDirection: 'row', alignItems: 'baseline', flexShrink: 0 },
  macroVal: { fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textPrimary },
  macroDenom: { fontSize: 12, color: colors.textMuted, fontWeight: '400' },
  macroSep: { height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginVertical: 12 },

  // Section label
  sectionLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase' },

  // Colors
  cOk: { color: colors.ok },
  cWarn: { color: colors.warn },
  cAlert: { color: colors.alert },
  cMuted: { color: colors.textMuted },
  cPrimary: { color: colors.textPrimary },
  cBlue: { color: colors.brandBlue },

  // Food list
  foodRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  foodDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok, marginTop: 5 },
  foodName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  foodMeta: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  foodSub: { fontSize: 11, color: colors.textFaint, marginTop: 2 },
  foodDel: { fontSize: 14, color: colors.textFaint, paddingLeft: 8 },

  // Footer CTA
  footerFade: { position: 'absolute', top: -28, left: 0, right: 0, height: 28, backgroundColor: '#0A0C10', opacity: 0.85 },
  footerWrap: { paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0A0C10' },
  cta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    height: 52, borderRadius: 16, backgroundColor: '#E2231A',
    shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 }, elevation: 6,
  },
  ctaPlus: { fontSize: 22, color: '#fff', fontWeight: '400' },
  ctaText: { fontSize: 16, color: '#fff', fontWeight: '700' },
});
