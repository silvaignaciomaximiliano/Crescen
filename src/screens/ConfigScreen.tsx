import React, { useState, useEffect, useRef, useContext, createContext, useCallback } from 'react';
import { View, Text, ScrollView, TextInput, StyleSheet, Platform, Linking, Alert, Keyboard, Switch, KeyboardAvoidingView, Dimensions, InteractionManager } from 'react-native';
import { Touchable } from '../ui/Touchable';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { captureError } from '../lib/sentry';
import Constants from 'expo-constants';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { colors, radius, space } from '../theme';
import { Card } from '../ui/Card';
import { PrimaryButton } from '../ui/PrimaryButton';
import { BottomSheetModal } from '../ui/BottomSheetModal';
import { SegmentedControl } from '../ui/SegmentedControl';
import { useAppStorage } from '../hooks/useAppStorage';
import { useAuth } from '../hooks/useAuth';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { utcToLocalDateKey } from '../utils/dateKeys';
import { useWearableMetrics, BRAND_BY_PACKAGE, PACKAGE_BY_BRAND } from '../hooks/useWearableMetrics';
import { companionAppFor, deviceNameFor } from '../utils/companionApp';
import { useSubscription } from '../hooks/useSubscription';
import { useNutriSubscription } from '../hooks/useNutriSubscription';
import { useDayClosure } from '../providers/DayClosureProvider';
import { useSummaryService } from '../hooks/useSummaryService';
import { supabase } from '../lib/supabaseClient';
import { authFetch } from '../lib/authFetch';
import { buildUserDataExport } from '../lib/dataExport';
import { deliverExport } from '../lib/dataExportShare';
import { RANGE_PRESETS_BY_GOAL } from '../domain/energyBalance/classifyEnergyBalance';
import { APPLE_HEALTH_ENABLED, HEALTH_CONNECT_ENABLED } from '../config/featureFlags';
import Svg, { Path } from 'react-native-svg';
import { trackEvent } from '../lib/analytics';
import { HealthSource, openHealthSettings } from '../hooks/useHealthKit';

interface Props { onBack: () => void; onReconectarWhoop: () => void; onDisconnectWearable?: () => void; onOpenPrivacy?: () => void; onOpenTerms?: () => void; onOpenPaywall?: () => void; healthSource?: HealthSource; healthBrand?: string | null; }
type Goal = 'deficit' | 'manten' | 'super';
const GOAL_LABELS: Record<Goal, string> = { deficit: '↓ Déficit', manten: '→ Mantener', super: '↑ Superávit' };

function formatFechaCorta(iso: string): string {
  const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  const d = new Date(iso);
  // getUTCDate/getUTCMonth para evitar el offset de zona horaria que puede cambiar el día.
  return `${d.getUTCDate()} de ${MESES[d.getUTCMonth()]}`;
}

function NutriLinkSection({ onLinked }: { onLinked?: () => void }) {
  const [code, setCode] = useState('');
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  const [paused, setPaused] = useState(false);

  const handleLink = async () => {
    if (code.length !== 6) { setError('Código de 6 caracteres'); return; }
    setLinking(true);
    setError(null);
    trackEvent('nutri_link_started', 'config');
    try {
      const res = await authFetch('/functions/v1/nutri-invite', { body: { action: 'redeem', code: code.toUpperCase() } });
      if (!res) { setError('Sesión expirada'); setLinking(false); trackEvent('nutri_link_failed', 'config', { reason: 'session_expired' }); return; }
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Error al vincular'); trackEvent('nutri_link_failed', 'config', { reason: data.error || 'invalid_code' }); }
      else { setLinked(true); setPaused(data.personal_paused === true); trackEvent('nutri_link_completed', 'config'); onLinked?.(); }
    } catch (e: any) { captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'nutri_link' } }); setError(e.message || 'Error de conexión'); trackEvent('nutri_link_failed', 'config', { reason: 'network_error' }); }
    setLinking(false);
  };

  if (linked) {
    return (
      <View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok }} />
          <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.ok }}>✓ Vinculado</Text>
        </View>
        {paused && (
          <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 8, lineHeight: 17 }}>
            Tu plan personal fue pausado mientras estés vinculado con tu nutricionista. Se reactivará automáticamente si te desvinculan.
          </Text>
        )}
      </View>
    );
  }

  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <TextInput
          style={{ flex: 1, backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 13, height: 44, paddingHorizontal: 12, fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 16, color: colors.textPrimary, letterSpacing: 3, textTransform: 'uppercase' }}
          value={code}
          onChangeText={(v) => { setCode(v.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase()); setError(null); }}
          placeholder="CÓDIGO"
          placeholderTextColor={colors.textFaint}
          autoCapitalize="characters"
          maxLength={6}
        />
        <Touchable
          style={{ backgroundColor: colors.brand, borderRadius: 13, paddingHorizontal: 18, justifyContent: 'center', opacity: linking ? 0.6 : 1 }}
          onPress={handleLink}
          disabled={linking}
        >
          <Text style={{ fontFamily: 'Inter', fontWeight: '700', fontSize: 14, color: '#fff' }}>Vincular</Text>
        </Touchable>
      </View>
      {error && <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.brand, marginTop: 8 }}>{error}</Text>}
    </View>
  );
}

const SPECIALTY_OPTIONS = [
  'Nutrición General e Integral',
  'Nutrición Deportiva',
  'Nutrición Familiar y Ciclo Vital',
  'Nutrición Clínica y Alta Complejidad',
];

function NutriProfileSection() {
  const { profile } = useAppStorage();
  const { user } = useAuth();
  const [specs, setSpecs] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  React.useEffect(() => {
    if (!user) return;
    supabase.from('profiles').select('specialties').eq('id', user.id).single().then(({ data }) => {
      if (data?.specialties) setSpecs(data.specialties);
      setLoading(false);
    });
  }, [user?.id]);

  return (
    <>
      <Text style={{ fontSize: 12, fontWeight: '500', color: colors.textSecondary, marginBottom: 8, marginTop: 4 }}>Especialidades</Text>
      {specs.length > 0 ? specs.map(spec => (
        <View key={spec} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5 }}>
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: colors.brand }} />
          <Text style={{ fontSize: 13, color: colors.textPrimary, fontFamily: 'Inter' }}>{spec}</Text>
        </View>
      )) : (
        <Text style={{ fontSize: 13, color: colors.textFaint, marginBottom: 4 }}>Sin especialidades configuradas</Text>
      )}
    </>
  );
}

// ─── Scroll-into-view on keyboard show ───────────────────────────────────────
// The live inline editors are PillEdit (everything under "objetivo nutricional") and
// DataRow (peso/altura/edad). Both reveal a TextInput on tap. (RangeRow/ProtRow/
// CarbGoalRow/MacroRangeRow further down are dead code — not rendered anywhere.)
// The KeyboardAvoidingView can't reach them (they appear on tap, and on iOS the KAV is
// inert by the conservative choice), so a field near the bottom stays under the
// keyboard. Fix: when the keyboard appears with a field being edited, measure it against
// the ScrollView and scroll it above the keyboard — WITHOUT depending on KAV (works on
// iOS/Android/web the same).
//
// CRITICAL: the measured ref (fieldRef) MUST be on an ALWAYS-mounted View that tightly
// wraps only that field's control. PillEdit's bug was a ref on the edit-only View, which
// isn't mounted yet when registerActiveField runs at press → measureInWindow saw null
// and never scrolled. DataRow always worked because its ref is on the persistent row.
//
// Air between the focused field and the top edge of the keyboard. DESIGN CRITERION,
// NOT MEASURED: 24dp is a reasonable breathing gap (more than a minimal gap, less than
// a big jump). If it looks too tight or too loose on device, adjust here.
const KEYBOARD_SCROLL_MARGIN_DP = 24;

interface ScrollIntoViewCtx {
  scrollRef: React.RefObject<ScrollView | null> | null;
  // Registers the field's outer View ref as "the field being edited".
  registerActiveField: (ref: React.RefObject<View | null>) => void;
  clearActiveField: () => void;
}
// Defaults are no-ops so an editor rendered OUTSIDE the provider (by mistake) never
// crashes — it just doesn't scroll (silent fallback).
const ScrollIntoViewContext = createContext<ScrollIntoViewCtx>({
  scrollRef: null,
  registerActiveField: () => {},
  clearActiveField: () => {},
});

export function ConfigScreen({ onBack, onReconectarWhoop, onDisconnectWearable, onOpenPrivacy, onOpenTerms, onOpenPaywall, healthSource, healthBrand }: Props) {
  const { profile, saveProfile } = useAppStorage();
  const { signOut, user } = useAuth();
  const { status: whoopStatus } = useWhoopAuth();
  const { lastUpdated, needsReconnect, connectionState, originConflict, cycleDateKey } = useWearableMetrics();
  const { sub, checkout, isNutriPatient, wasNutriUnlinked, dismissNutriUnlinked, refresh: refreshSub } = useSubscription();
  const nutri = useNutriSubscription();
  const { runClosureSweep } = useDayClosure();
  const summaryService = useSummaryService();
  const [savedOk, setSavedOk] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [biometricEnabled, setBiometricEnabled] = useState(false);

  // Use connectionState from hook — single source of truth (shared with Dashboard).
  // 'connecting' (first sync in flight) is treated as 'loading' HERE: Config is a
  // secondary surface for that story (the primary is HOY/selector/onboarding), and the
  // loading branch renders a neutral empty status — never the alarming "Reconectar" that
  // the Android else-branch would otherwise show during a normal first sync.
  const wearableState = connectionState === 'connecting' ? 'loading' : connectionState;
  const staleHours = lastUpdated ? Math.floor((Date.now() - lastUpdated.getTime()) / 3600_000) : 0;

  // ─── Scroll-into-view wiring ───────────────────────────────────────────────
  const scrollRef = useRef<ScrollView>(null);
  const scrollYRef = useRef(0); // current scroll offset, tracked via onScroll
  const activeFieldRef = useRef<React.RefObject<View | null> | null>(null);
  const kbHeight = useKeyboardHeight();
  const prevKbHeightRef = useRef(0);

  // Measure the active field's on-screen position and scroll it above the keyboard
  // ONLY if it's actually covered — no jump if it's already visible.
  //
  // FIRST-TOUCH FIX: on Android, useKeyboardHeight uses keyboardDidShow (fires AFTER the
  // keyboard animates in), but the ScrollView layout (adjustResize) may still be shifting
  // at that moment, so measureInWindow would read a position that's about to change — the
  // scroll ran against a stale layout, so it fell short on the FIRST touch (on the second,
  // the layout was already settled). Fix: defer the measure to the NEXT FRAME so it reads
  // the committed layout. This is a layout-pass wait (requestAnimationFrame), NOT a guessed
  // time threshold — it self-adjusts to the device's frame timing.
  const measureAndScroll = useCallback((kbH: number) => {
    const fieldRef = activeFieldRef.current?.current as any;
    const scroll = scrollRef.current as any;
    if (!fieldRef || !scroll || kbH <= 0 || !fieldRef.measureInWindow) return;
    // measureInWindow → absolute position on screen (accounts for current scroll).
    fieldRef.measureInWindow((_x: number, screenY: number, _w: number, fieldH: number) => {
      const winH = Dimensions.get('window').height;
      const keyboardTop = winH - kbH;              // top edge of the keyboard on screen
      const fieldBottom = screenY + fieldH;
      const covered = fieldBottom > keyboardTop - KEYBOARD_SCROLL_MARGIN_DP;
      if (!covered) return;                        // already visible → do nothing
      // How much to move up so the field bottom sits MARGIN above the keyboard.
      const delta = fieldBottom - (keyboardTop - KEYBOARD_SCROLL_MARGIN_DP);
      scroll.scrollTo?.({ y: scrollYRef.current + delta, animated: true });
    });
  }, []);

  const maybeScrollActiveIntoView = useCallback((kbH: number) => {
    // FIRST-TOUCH FIX (v2): a single requestAnimationFrame wasn't enough — on Android the
    // ScrollView keeps reflowing (adjustResize) for MORE than one frame after
    // keyboardDidShow, so measuring one frame later still read a pre-final layout. Instead
    // wait for interactions/animations to settle via InteractionManager, which resolves
    // once the keyboard animation + layout pass are done — evidence that motion finished,
    // not a guessed delay. Fixes the first-touch miss without a magic number.
    InteractionManager.runAfterInteractions(() => measureAndScroll(kbH));
  }, [measureAndScroll]);

  const registerActiveField = useCallback((ref: React.RefObject<View | null>) => {
    activeFieldRef.current = ref;
    // If the keyboard is ALREADY open (user tapped another field without the keyboard
    // hiding), kbHeight won't change → the effect won't fire. Trigger a measure now.
    if (kbHeight > 0) maybeScrollActiveIntoView(kbHeight);
  }, [kbHeight, maybeScrollActiveIntoView]);

  const clearActiveField = useCallback(() => { activeFieldRef.current = null; }, []);

  // React to the keyboard APPEARING (0 → visible). Do NOT re-scroll on height changes
  // while already visible (Android predictive/language can change kb height; a field
  // already scrolled into view shouldn't jump again).
  useEffect(() => {
    const wasHidden = prevKbHeightRef.current === 0;
    if (kbHeight > 0 && wasHidden) {
      maybeScrollActiveIntoView(kbHeight);
    } else if (kbHeight === 0) {
      activeFieldRef.current = null;
    }
    prevKbHeightRef.current = kbHeight;
  }, [kbHeight, maybeScrollActiveIntoView]);

  // openHealthSettings imported from useHealthKit — single shared implementation (iOS deep
  // link + Android ACTION_HEALTH_CONNECT_SETTINGS via the library). No local copy.

  // Open the store listing to rate the app. Explicit user action → send to the store
  // (not StoreReview, whose dialog may silently not appear). iOS: deep link straight to
  // the review form. Android: market:// (opens the Play app); if Play isn't installed
  // openURL rejects → fall back to the web listing so it never does nothing.
  const rateApp = () => {
    if (Platform.OS === 'ios') {
      Linking.openURL('itms-apps://apps.apple.com/app/id6786128545?action=write-review').catch(() => {
        Linking.openURL('https://apps.apple.com/app/id6786128545?action=write-review');
      });
    } else if (Platform.OS === 'android') {
      Linking.openURL('market://details?id=app.crescen.android').catch(() => {
        Linking.openURL('https://play.google.com/store/apps/details?id=app.crescen.android');
      });
    }
  };

  // Load biometric preference on mount
  useEffect(() => {
    if (Platform.OS === 'web') return;
    SecureStore.getItemAsync('crescen_biometric_enabled').then(v => {
      setBiometricEnabled(v === 'true');
    }).catch(() => {});
  }, []);

  const [weight, setWeight] = useState(profile?.weight ?? '75');
  const [height, setHeight] = useState(profile?.height ?? '178');
  const [age, setAge] = useState(profile?.age ?? '32');
  const [goal, setGoal] = useState<Goal>((profile?.goal as Goal) ?? 'deficit');
  const [protGoal, setProtGoal] = useState(profile?.protGoal ?? '150');
  const [carbGoal, setCarbGoal] = useState(profile?.carbGoal ?? '');
  const [protRangeMin, setProtRangeMin] = useState(profile?.protRangeMin ?? '90');
  const [protRangeMax, setProtRangeMax] = useState(profile?.protRangeMax ?? '100');
  const [carbRangeMin, setCarbRangeMin] = useState(profile?.carbRangeMin ?? '90');
  const [carbRangeMax, setCarbRangeMax] = useState(profile?.carbRangeMax ?? '100');
  const [protMonthThreshold, setProtMonthThreshold] = useState(profile?.protMonthThreshold ?? '90');
  const [carbMonthThreshold, setCarbMonthThreshold] = useState(profile?.carbMonthThreshold ?? '90');
  const _goalPreset = RANGE_PRESETS_BY_GOAL[(profile?.goal as Goal) ?? 'deficit'];
  const [balanceMin, setBalanceMin] = useState(profile?.balanceMin ?? String(_goalPreset.deficitMin));
  const [balanceMax, setBalanceMax] = useState(profile?.balanceMax ?? String(_goalPreset.deficitMax));

  // Modo objetivo (sin wearable). isTargetMode gobierna qué sección de calorías se muestra.
  const isTargetMode = profile?.trackingMode === 'target';
  const [caloricTarget, setCaloricTarget] = useState(profile?.caloricTarget ?? '');
  const [targetRangeMin, setTargetRangeMin] = useState(profile?.targetRangeMin ?? '90');
  const [targetRangeMax, setTargetRangeMax] = useState(profile?.targetRangeMax ?? '110');

  const [confirmAction, setConfirmAction] = useState<'cerrar' | 'reconectar' | 'cancelar' | null>(null);
  const [passModal, setPassModal] = useState(false);
  const [emailModal, setEmailModal] = useState(false);
  const [originModal, setOriginModal] = useState(false);
  // Auto-open origin modal when there's a conflict (user arrived from HOY "Seleccionar fuente")
  useEffect(() => { if (wearableState === 'origin_conflict' && originConflict) setOriginModal(true); }, []);
  const [planModal, setPlanModal] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [newPassRepeat, setNewPassRepeat] = useState('');
  const [currentPass, setCurrentPass] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailConfirmPass, setEmailConfirmPass] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);  const [feedbackModal, setFeedbackModal] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [feedbackType, setFeedbackType] = useState<'problema' | 'mejora' | 'conexion'>('problema');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [cancelModal, setCancelModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [nutriModal, setNutriModal] = useState(false);
  const [nutriCode, setNutriCode] = useState('');
  const [nutriLoading, setNutriLoading] = useState(false);
  const [nutriResult, setNutriResult] = useState<string | null>(null);

  // OAuth detection — unified criterion using app_metadata.providers
  const providers = user?.app_metadata?.providers as string[] | undefined;
  const isOAuthOnly = !!providers && providers.length > 0 && !providers.includes('email');
  const oauthProviderLabel = isOAuthOnly
    ? (providers!.includes('google') ? 'Google' : providers!.includes('apple') ? 'Apple' : null)
    : null;

  const profileName = profile?.name || user?.user_metadata?.full_name || '';
  const hasName = profileName.length > 0;
  const initials = hasName
    ? profileName.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()
    : (user?.email?.[0]?.toUpperCase() || '?');

  const autoSave = async () => {
    // Validate: min must not exceed max for any range pair
    const bMin = parseInt(balanceMin) || 0;
    const bMax = parseInt(balanceMax) || 0;
    const pMin = parseInt(protRangeMin) || 0;
    const pMax = parseInt(protRangeMax) || 0;
    const cMin = parseInt(carbRangeMin) || 0;
    const cMax = parseInt(carbRangeMax) || 0;

    if (bMin > bMax) { setRangeError('Calorías: el mínimo no puede superar al máximo'); return; }
    if (pMin > pMax) { setRangeError('Proteína: el mínimo no puede superar al máximo'); return; }
    if (parseInt(carbGoal) > 0 && cMin > cMax) { setRangeError('Carbohidratos: el mínimo no puede superar al máximo'); return; }
    setRangeError(null);

    // Close pending days with current (old) config before saving new values
    const today = new Date().toISOString().split('T')[0];
    await runClosureSweep();
    await summaryService.updateOpenDayConfig(today, { goal, balanceMin: parseFloat(balanceMin), balanceMax: parseFloat(balanceMax) });
    saveProfile({ weight, height, age, goal, protGoal, carbGoal: carbGoal || undefined, protRangeMin, protRangeMax, carbRangeMin, carbRangeMax, protMonthThreshold, carbMonthThreshold, balanceMin, balanceMax, goalsCustomized: true });
    setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
  };

  // Modo objetivo: guardar el objetivo de calorías + su rango. Cierra días pendientes con la
  // config vieja y actualiza el día abierto con el nuevo caloric_target + rango (snapshot).
  const saveTarget = async () => {
    const tMin = parseInt(targetRangeMin) || 0;
    const tMax = parseInt(targetRangeMax) || 0;
    if (tMin > tMax) { setRangeError('Objetivo: el mínimo no puede superar al máximo'); return; }
    setRangeError(null);
    const ct = parseInt(caloricTarget) || 0;
    // El día abierto a actualizar es el VIGENTE (cycleDateKey con corte 04:00 en target), NO la
    // fecha UTC cruda: entre 00:00 y 04:00 el día vigente es el de ayer-calendario y su fila tiene
    // ese derived_date. Usar la fecha UTC erraría la fila abierta.
    const today = cycleDateKey ?? new Date().toISOString().split('T')[0];
    await runClosureSweep();
    if (ct > 0) {
      await summaryService.updateOpenDayConfig(today, { goal, balanceMin: tMin, balanceMax: tMax, caloricTarget: ct });
    }
    saveProfile({ weight, height, age, goal, protGoal, carbGoal: carbGoal || undefined, protRangeMin, protRangeMax, carbRangeMin, carbRangeMax, protMonthThreshold, carbMonthThreshold, balanceMin, balanceMax, trackingMode: 'target', caloricTarget: caloricTarget || undefined, targetRangeMin, targetRangeMax });
    setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
  };

  const goalIdx = goal === 'deficit' ? 0 : goal === 'manten' ? 1 : 2;

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        {Platform.OS !== 'android' && <Touchable onPress={onBack} style={{ flex: 1 }}><Text style={s.back}>‹</Text></Touchable>}
        {Platform.OS === 'android' && <View style={{ flex: 1 }} />}
        <Text style={s.headerTitle}>Configuración</Text>
        <View style={{ flex: 1 }} />
      </View>

      {/* KAV so inline edits (objetivos/proteína/carbos, mid/lower list) rise above the
          keyboard on Android. Conservative: iOS undefined (inert — unchanged), Android
          'height'. Header stays outside (top, never covered). */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? undefined : 'height'}>
      <ScrollIntoViewContext.Provider value={{ scrollRef, registerActiveField, clearActiveField }}>
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => { scrollYRef.current = e.nativeEvent.contentOffset.y; }}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => Keyboard.dismiss()}
      >

        {/* PERFIL — unified for nutri (name + specialties in one card) */}
        <Text style={s.secLabel}>PERFIL</Text>
        <Card style={[s.profileCard, profile?.isNutri && { flexDirection: 'column', alignItems: 'stretch', gap: 12 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={s.profileAvatar}><Text style={s.avatarText}>{initials}</Text></View>
            <View>
              <Text style={s.profileName}>{hasName ? profileName : (user?.email || '')}</Text>
              {hasName && user?.email && <Text style={{ fontSize: 12, color: colors.textMuted, fontFamily: 'Inter', marginTop: 2 }}>{user.email}</Text>}
            </View>
          </View>
          {/* Nutri specialties inline */}
          {profile?.isNutri && <NutriProfileSection />}
        </Card>

        {/* WEARABLE */}
        <Text style={s.secLabel}>WEARABLE</Text>
        {/* UNIFIED — branch by SOURCE/ROLE, not by OS. The same card renders on web, iOS
            and Android; Whoop looks identical everywhere. (Apple/HC keep their own copy
            branches inside, and their dedicated connect/permission screens live in the
            health flow, not here.) Previously this was split by Platform.OS into two
            divergent trees (iOS: heart icon + "Cambiar o desconectar"; Android/Web: dot +
            "Sincronizar", a label that didn't match what the row does — it opens the
            selector). */}
        {(profile?.isNutri && !profile?.wearableModel) ? (
          /* NUTRI SIN WEARABLE — mensaje adaptado (un nutricionista sin wearable propio).
             Hoy detrás de NUTRI_ROLE_ENABLED (rol apagado), NO es código muerto: cuando el
             rol se reactive, este caso vuelve a verse. Antes vivía solo en el branch Android;
             al unificar se aplica a las tres plataformas (iOS antes no lo tenía → un nutri en
             iOS veía la UI genérica de conexión de wearable en su lugar). */
          <Card style={{ padding: 16 }}>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 20, marginBottom: 14, fontFamily: 'Inter' }}>
              Conecta un wearable para ver tus propias métricas de recuperación, sueño y gasto calórico.
            </Text>
            <Touchable
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 }}
              onPress={onReconectarWhoop}
            >
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Conectar wearable</Text>
              <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
            </Touchable>
          </Card>
        ) : (
          /* ═══ 5-state wearable display (Whoop/Apple/HC · web/iOS/Android) ═══ */
          healthSource ? (
            wearableState === 'disconnected' ? (
              /* PERMISOS REVOCADOS O TOKEN MUERTO */
              <Card style={{ padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: 'rgba(226,35,26,0.12)', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                    <Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>
                      {healthBrand || (healthSource === 'apple' ? 'Apple Salud' : healthSource === 'health_connect' ? 'Health Connect' : 'Whoop')}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>{healthSource === 'whoop' ? 'Desconectado' : 'Sin datos'}</Text>
                </View>
                <Text style={{ fontSize: 12, color: colors.textFaint, lineHeight: 17, fontFamily: 'Inter', marginBottom: 12 }}>
                  {/* (c) Texto por plataforma. "Ajustes > Salud > Crescen" es terminología iOS —
                      no aplica a Android/Health Connect. HC: guiar a la app del wearable + Health
                      Connect. Apple: sin cambios. Whoop: sin cambios. */}
                  {healthSource === 'whoop'
                    ? 'La conexión se perdió. Reconecta para seguir sincronizando.'
                    : healthSource === 'health_connect'
                      ? `No llegan datos de tu wearable. Revisa que ${profile?.wearableModel && PACKAGE_BY_BRAND[profile.wearableModel] ? companionAppFor(profile.wearableModel) : 'la app de tu wearable'} comparta con Health Connect.`
                      : 'No llegan datos de tu wearable. Puede ser un problema de permisos o que tu reloj no ha sincronizado. Verifica en Ajustes > Salud > Crescen.'}
                </Text>
                <Touchable onPress={(healthSource === 'apple' || healthSource === 'health_connect') ? openHealthSettings : onReconectarWhoop} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' }}>
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>
                    {healthSource === 'whoop' ? 'Reconectar' : healthSource === 'health_connect' ? 'Abrir Health Connect' : 'Verificar en Ajustes de Salud'}
                  </Text>
                  <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
                </Touchable>
              </Card>
            ) : (
              /* CONNECTED / STALE / OFFLINE / NO_DATA / LOADING — all non-error states */
              <Card style={{ padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
                  <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: wearableState === 'no_data' ? 'rgba(245,165,36,0.12)' : wearableState === 'stale' ? 'rgba(245,165,36,0.12)' : wearableState === 'offline' ? 'rgba(138,147,162,0.12)' : 'rgba(47,191,113,0.12)', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}>
                    <Svg width={18} height={18} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={wearableState === 'no_data' ? colors.warn : wearableState === 'stale' ? colors.warn : wearableState === 'offline' ? colors.textMuted : '#2FBF71'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>
                      {healthBrand || (healthSource === 'apple' ? 'Apple Salud' : healthSource === 'health_connect' ? 'Health Connect' : 'Whoop')}
                    </Text>
                  </View>
                  {/* ITEM 6: distinguir "Conectando" (primer sync en curso) y "Esperando datos"
                      (conectado, sin datos) de "Conectado ✓" (hay datos). "connecting" se colapsa a
                      wearableState='loading', así que se lee del connectionState crudo. */}
                  <Text style={{ fontSize: 12, fontWeight: '600', color: connectionState === 'connecting' ? colors.brandBlue : wearableState === 'no_data' ? colors.warn : wearableState === 'stale' ? colors.warn : wearableState === 'offline' ? colors.textMuted : colors.ok, fontFamily: 'Inter' }}>
                    {connectionState === 'connecting' ? 'Conectando' : wearableState === 'no_data' ? 'Esperando datos' : wearableState === 'stale' ? `Sin datos hace ${staleHours}h` : wearableState === 'offline' ? 'Sin conexión' : wearableState === 'loading' ? '' : 'Conectado ✓'}
                  </Text>
                </View>
                <Text style={{ fontSize: 12, color: colors.textFaint, lineHeight: 17, fontFamily: 'Inter', marginBottom: 12 }}>
                  {connectionState === 'connecting'
                    // Primer sync en curso: "Conectando con {plataforma}". NUNCA "Sincronizado"
                    // (ese era el bug: connecting→loading caía al else "Sincronizado").
                    ? (healthSource === 'apple' ? 'Conectando con Apple Salud' : healthSource === 'health_connect' ? 'Conectando con Health Connect' : 'Conectando con tu wearable')
                    : wearableState === 'no_data'
                    // 'no_data' = conectado pero sin datos todavía. "Esperando datos", nunca "Sincronizado".
                    // Whoop: ciclo no procesado aún (estado normal de la mañana). Apple: Apple Salud.
                    // HC marca mapeada: nombra la marca. HC sin marca: genérico.
                    ? (healthSource === 'whoop'
                        ? 'Whoop aún no procesó tu ciclo de hoy. Tus calorías aparecen cuando termine de calcularlo, normalmente en la mañana.'
                        : healthSource === 'apple'
                          ? 'Esperando datos de Apple Salud. Aparecen cuando tu dispositivo sincronice con la app Salud.'
                          : (profile?.wearableModel && PACKAGE_BY_BRAND[profile.wearableModel])
                            // Punto 2: nombres consistentes con HOY — deviceNameFor ("Samsung Galaxy")
                            // y companionAppFor ("Samsung Health"), no el wearable_model crudo.
                            ? `Esperando datos de ${deviceNameFor(profile.wearableModel)}. Abre ${companionAppFor(profile.wearableModel)} y revisa que comparta con Health Connect.`
                            : 'Esperando datos de tu wearable. Revisa que la app de tu wearable comparta con Health Connect.')
                    : wearableState === 'offline' ? 'Sin conexión a internet. Los datos se actualizarán al reconectar.' : healthSource === 'apple' ? 'Sincronizado vía Apple Salud · solo lectura' : healthSource === 'health_connect' ? 'Sincronizado vía Health Connect · solo lectura' : 'Conexión directa · solo lectura'}
                </Text>
                <Touchable onPress={onReconectarWhoop} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' }}>
                  <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: 'Inter' }}>Cambiar o desconectar</Text>
                  <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
                </Touchable>
              </Card>
            )
          ) : (
            /* ESTADO 1 — SIN CONEXIÓN */
            <Card style={{ padding: 14 }}>
              <Touchable style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }} onPress={onReconectarWhoop}>
                <View>
                  <Text style={{ fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' }}>Conecta tu wearable</Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 3, fontFamily: 'Inter' }}>
                    {Platform.OS === 'ios'
                      ? (APPLE_HEALTH_ENABLED ? 'Apple Health · Whoop' : 'Whoop')
                      : (HEALTH_CONNECT_ENABLED ? 'Health Connect · Whoop' : 'Whoop')}
                  </Text>
                </View>
                <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Conectar</Text>
              </Touchable>
            </Card>
          )
        )}

        {/* ACCESO MODO OBJETIVO — "Usar sin wearable (seguir un objetivo)".
            Visible solo cuando NO hay wearable conectado y NO está ya en modo objetivo. Activa
            trackingMode='target' (el usuario define el objetivo arriba en OBJETIVO DE CALORÍAS).
            Conectar un wearable vuelve a 'wearable' (completeOnboarding/saveProfile de los commits). */}
        {!isTargetMode && !healthSource && !isNutriPatient && (
          <Touchable
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 4, marginTop: 10 }}
            onPress={() => saveProfile({ ...profile!, trackingMode: 'target' })}
          >
            <Text style={{ fontSize: 14, fontWeight: '500', color: colors.textPrimary, fontFamily: 'Inter' }}>Usar sin wearable (seguir un objetivo)</Text>
            <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
          </Touchable>
        )}

        {/* FUENTE DE CALORÍAS — only for Health Connect.
            ITEM 7: hidden for MAPPED brands (Garmin/Samsung/Fitbit/Oura — those in PACKAGE_BY_BRAND).
            For a mapped brand the live sync and the day-closure read BOTH filter by that brand's
            package (PACKAGE_BY_BRAND[wearable_model]); the origin selector is NOT consulted, so it's
            dead UI that only confuses ("Automático" while the real filter is the brand). Kept for
            Polar and "Otro wearable" (no known package) where discovery genuinely governs the read. */}
        {healthSource === 'health_connect' && !(profile?.wearableModel && PACKAGE_BY_BRAND[profile.wearableModel]) && (
          <Touchable
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, paddingHorizontal: 4, marginTop: 10 }}
            onPress={() => setOriginModal(true)}
          >
            <Text style={{ fontSize: 14, fontWeight: '500', color: colors.textPrimary, fontFamily: 'Inter' }}>Fuente de calorías</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter' }}>
                {profile?.wearableDataOrigin ? (BRAND_BY_PACKAGE[profile.wearableDataOrigin] || profile.wearableDataOrigin) : 'Automático'}
              </Text>
              <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
            </View>
          </Touchable>
        )}

        {/* DATOS PERSONALES — solo si tiene wearable (deportista activo) */}
        {profile?.isNutri && !profile?.wearableModel && (
          <Card style={{ padding: 16, marginBottom: 14, borderColor: 'rgba(46,123,232,0.25)' }}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brandBlue }}>
              ¿Querés usar Crescen para tu propio balance?
            </Text>
            <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.textMuted, marginTop: 4, lineHeight: 17 }}>
              Conecta un wearable para trackear tu gasto calórico y registrar tu balance personal, además de atender pacientes.
            </Text>
          </Card>
        )}
        {(!profile?.isNutri || profile?.wearableModel) && (
          <>
            <Text style={s.secLabel}>DATOS PERSONALES</Text>
            {!profile?.weight && (
              <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.brandBlue, marginBottom: 8 }}>
                Ingresa tu peso para activar el objetivo de proteína en g/kg.
              </Text>
            )}
            {isNutriPatient ? (
              /* Read-only mode for linked patients */
              <Card style={{ padding: 2, paddingHorizontal: 16 }}>
                <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                  <Text style={s.rowLabel}>Peso</Text>
                  <Text style={s.valDisplay}>{weight} <Text style={s.unit}>kg</Text></Text>
                </View>
                <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                  <Text style={s.rowLabel}>Altura</Text>
                  <Text style={s.valDisplay}>{height} <Text style={s.unit}>cm</Text></Text>
                </View>
                <View style={s.dataRow}>
                  <Text style={s.rowLabel}>Edad</Text>
                  <Text style={s.valDisplay}>{age} <Text style={s.unit}>años</Text></Text>
                </View>
              </Card>
            ) : (
              <Card style={{ padding: 2, paddingHorizontal: 16 }}>
                <DataRow label="Peso" value={weight} unit="kg" onChange={setWeight} onBlur={autoSave} validate={(v) => { const n = parseFloat(v.replace(',', '.')); if (isNaN(n)) return null; if (n < 20 || n > 300) return 'Rango: 20–300 kg'; return null; }} />
                <DataRow label="Altura" value={height} unit="cm" onChange={setHeight} onBlur={autoSave} border validate={(v) => { const n = parseFloat(v.replace(',', '.')); if (isNaN(n)) return null; if (n < 50 || n > 250) return 'La altura debe estar en centímetros (50–250)'; return null; }} />
                <DataRow label="Edad" value={age} unit="años" onChange={setAge} onBlur={autoSave} last />
              </Card>
            )}

            {/* OBJETIVO NUTRICIONAL — oculto si está vinculado a un nutri (el nutri define los objetivos) */}
            {!isNutriPatient ? (
              <>
                <Text style={s.secLabel}>{isTargetMode ? 'OBJETIVO DE CALORÍAS' : 'OBJETIVO NUTRICIONAL'}</Text>
                {/* Modo wearable: selector déficit/mantención/superávit + rango sobre el GASTO.
                    Modo objetivo: NO aplica (no hay gasto) → se oculta; se muestra el objetivo kcal/día. */}
                {!isTargetMode && (
                <SegmentedControl
                  segments={['Déficit', 'Mantener', 'Superávit']}
                  active={goalIdx}
                  onChange={async (i) => {
                    const g = (['deficit', 'manten', 'super'] as Goal[])[i];
                    setGoal(g);
                    const preset = RANGE_PRESETS_BY_GOAL[g];
                    const defs = [String(preset.deficitMin), String(preset.deficitMax)];
                    setBalanceMin(defs[0]); setBalanceMax(defs[1]);
                    // Close pending days with OLD config, then apply new
                    const today = new Date().toISOString().split('T')[0];
                    await runClosureSweep();
                    await summaryService.updateOpenDayConfig(today, { goal: g, balanceMin: parseFloat(defs[0]), balanceMax: parseFloat(defs[1]) });
                    saveProfile({ weight, height, age, goal: g, protGoal, carbGoal: carbGoal || undefined, protRangeMin, protRangeMax, carbRangeMin, carbRangeMax, balanceMin: defs[0], balanceMax: defs[1] });
                  }}
                />
                )}
                <Card style={{ padding: 0, paddingHorizontal: 16, paddingVertical: 12, marginTop: 14 }}>
                  {isTargetMode ? (
                    <>
                      {/* Objetivo de calorías (kcal/día) + su rango % PROPIO (no el del gasto). */}
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={s.rowLabel} maxFontSizeMultiplier={1.2}>Objetivo diario</Text>
                        <PillEdit value={caloricTarget || '—'} unit="kcal" onSave={saveTarget} renderEdit={(done, onBlur, onFocus) => (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <TextInput style={[s.pillInput, { width: 56 }]} value={caloricTarget} onChangeText={setCaloricTarget} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={5} autoFocus />
                            <Text style={s.unit}>kcal</Text>
                          </View>
                        )} />
                      </View>
                      <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'Inter', marginTop: 4 }} maxFontSizeMultiplier={1.2}>Cuánto quieres comer al día</Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                        <Text style={s.rowLabel} maxFontSizeMultiplier={1.2}>Rango</Text>
                        <PillEdit value={`${targetRangeMin}–${targetRangeMax}`} unit="%" onSave={saveTarget} renderEdit={(done, onBlur, onFocus) => (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <TextInput style={[s.pillInput, { width: 44 }]} value={targetRangeMin} onChangeText={setTargetRangeMin} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus />
                            <Text style={s.unit}>–</Text>
                            <TextInput style={[s.pillInput, { width: 44 }]} value={targetRangeMax} onChangeText={setTargetRangeMax} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} />
                            <Text style={s.unit}>%</Text>
                          </View>
                        )} />
                      </View>
                      <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'Inter', marginTop: 4 }} maxFontSizeMultiplier={1.2}>% del objetivo para considerar un día "en objetivo"</Text>

                      {/* Separator */}
                      <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginVertical: 12 }} />
                    </>
                  ) : (
                  <>
                  {/* Calorías */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={s.rowLabel} maxFontSizeMultiplier={1.2}>Calorías</Text>
                    <PillEdit value={`${balanceMin}–${balanceMax}`} unit="%" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <TextInput style={[s.pillInput, { width: 36 }]} value={balanceMin} onChangeText={setBalanceMin} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus />
                        <Text style={s.unit}>–</Text>
                        <TextInput style={[s.pillInput, { width: 36 }]} value={balanceMax} onChangeText={setBalanceMax} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} />
                        <Text style={s.unit}>%</Text>
                      </View>
                    )} />
                  </View>
                  <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'Inter', marginTop: 4 }} maxFontSizeMultiplier={1.2}>% de tu gasto diario que debes consumir para cumplir tu objetivo</Text>

                  {/* Separator */}
                  <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginVertical: 12 }} />
                  </>
                  )}

                  {/* Proteína */}
                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexShrink: 1 }}>
                        <Text style={s.rowLabel} maxFontSizeMultiplier={1.2}>Proteína</Text>
                        {parseFloat(weight) > 0 && parseInt(protGoal) > 0 && (
                          <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }} maxFontSizeMultiplier={1.2}>{(parseInt(protGoal) / parseFloat(weight)).toFixed(1)} g/kg</Text>
                        )}
                      </View>
                      <PillEdit value={protGoal} unit="g" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <TextInput style={[s.pillInput, { width: 50 }]} value={protGoal} onChangeText={setProtGoal} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" autoFocus />
                          <Text style={s.unit}>g</Text>
                        </View>
                      )} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter' }} maxFontSizeMultiplier={1.2}>
                        {parseInt(protGoal) > 0 ? `Cumple ${Math.round(parseInt(protGoal) * parseInt(protRangeMin) / 100)}–${Math.round(parseInt(protGoal) * parseInt(protRangeMax) / 100)} g` : ''}
                      </Text>
                      <PillEdit value={`${protRangeMin}–${protRangeMax}`} unit="%" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <TextInput style={[s.pillInput, { width: 44 }]} value={protRangeMin} onChangeText={setProtRangeMin} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus />
                          <Text style={s.unit}>–</Text>
                          <TextInput style={[s.pillInput, { width: 44 }]} value={protRangeMax} onChangeText={setProtRangeMax} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} />
                          <Text style={s.unit}>%</Text>
                        </View>
                      )} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter' }} maxFontSizeMultiplier={1.2}>Mes cumplido</Text>
                      <PillEdit value={protMonthThreshold || '—'} unit="% días" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <TextInput style={[s.pillInput, { width: 44 }]} value={protMonthThreshold} onChangeText={setProtMonthThreshold} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus placeholder="90" placeholderTextColor={colors.textFaint} />
                          <Text style={s.unit}>% días</Text>
                        </View>
                      )} />
                    </View>
                  </View>

                  {/* Separator */}
                  <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.06)', marginVertical: 12 }} />

                  {/* Carbohidratos */}
                  <View style={{ gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <Text style={s.rowLabel} maxFontSizeMultiplier={1.2} numberOfLines={1}>Carbohidratos</Text>
                      <PillEdit value={carbGoal || '—'} unit="g" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <TextInput style={[s.pillInput, { width: 50 }]} value={carbGoal} onChangeText={setCarbGoal} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" autoFocus placeholder="—" placeholderTextColor={colors.textFaint} />
                          <Text style={s.unit}>g</Text>
                        </View>
                      )} />
                    </View>
                    {parseInt(carbGoal) > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter' }} maxFontSizeMultiplier={1.2}>
                          Cumple {Math.round(parseInt(carbGoal) * parseInt(carbRangeMin) / 100)}–{Math.round(parseInt(carbGoal) * parseInt(carbRangeMax) / 100)} g
                        </Text>
                        <PillEdit value={`${carbRangeMin}–${carbRangeMax}`} unit="%" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <TextInput style={[s.pillInput, { width: 44 }]} value={carbRangeMin} onChangeText={setCarbRangeMin} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus />
                            <Text style={s.unit}>–</Text>
                            <TextInput style={[s.pillInput, { width: 44 }]} value={carbRangeMax} onChangeText={setCarbRangeMax} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} />
                            <Text style={s.unit}>%</Text>
                          </View>
                        )} />
                      </View>
                    )}
                    {parseInt(carbGoal) > 0 && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 12, color: colors.textFaint, fontFamily: 'Inter' }} maxFontSizeMultiplier={1.2}>Mes cumplido</Text>
                        <PillEdit value={carbMonthThreshold || '—'} unit="% días" onSave={autoSave} renderEdit={(done, onBlur, onFocus) => (
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <TextInput style={[s.pillInput, { width: 44 }]} value={carbMonthThreshold} onChangeText={setCarbMonthThreshold} onBlur={onBlur} onFocus={onFocus} selectTextOnFocus keyboardType="numeric" maxLength={3} autoFocus placeholder="90" placeholderTextColor={colors.textFaint} />
                            <Text style={s.unit}>% días</Text>
                          </View>
                        )} />
                      </View>
                    )}
                  </View>
                </Card>
                {rangeError && (
                  <Text style={{ fontSize: 12, fontFamily: 'Inter', color: colors.alert, marginTop: 6, paddingHorizontal: 4 }} maxFontSizeMultiplier={1.2}>
                    {rangeError}
                  </Text>
                )}
              </>
            ) : (
              <>
                <Text style={s.secLabel}>OBJETIVO NUTRICIONAL</Text>
                <Card style={{ padding: 2, paddingHorizontal: 16 }}>
                  <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.rowLabel}>Objetivo</Text>
                    <Text style={s.valDisplay}>{GOAL_LABELS[goal]}</Text>
                  </View>
                  <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.rowLabel}>Rango</Text>
                    <Text style={s.valDisplay}>{profile?.balanceMin || '—'}–{profile?.balanceMax || '—'} <Text style={s.unit}>%</Text></Text>
                  </View>
                  <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.rowLabel}>Proteína</Text>
                    <Text style={s.valDisplay}>{protGoal} <Text style={s.unit}>g/día</Text></Text>
                  </View>
                  <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.rowLabel}>Rango proteína</Text>
                    <Text style={s.valDisplay}>{profile?.protRangeMin || '90'}–{profile?.protRangeMax || '100'} <Text style={s.unit}>%</Text></Text>
                  </View>
                  {carbGoal && parseInt(carbGoal) > 0 && (
                    <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                      <Text style={s.rowLabel}>Carbohidratos</Text>
                      <Text style={s.valDisplay}>{carbGoal} <Text style={s.unit}>g</Text></Text>
                    </View>
                  )}
                  {carbGoal && parseInt(carbGoal) > 0 && (
                    <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                      <Text style={s.rowLabel}>Rango carbohidratos</Text>
                      <Text style={s.valDisplay}>{profile?.carbRangeMin || '90'}–{profile?.carbRangeMax || '100'} <Text style={s.unit}>%</Text></Text>
                    </View>
                  )}
                  {profile?.nutriCaloricRef && (
                    <View style={s.dataRow}>
                      <Text style={s.rowLabel}>Referencia</Text>
                      <Text style={s.valDisplay}>{profile.nutriCaloricRef} <Text style={s.unit}>kcal{profile.nutriCaloricRefDate ? ` · ${new Date(profile.nutriCaloricRefDate + 'T12:00:00').toLocaleDateString('es-CL', { day: 'numeric', month: 'short' })}` : ''}</Text></Text>
                    </View>
                  )}
                </Card>
                <View style={{ marginTop: 8, paddingHorizontal: 4 }}>
                  <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textFaint, lineHeight: 17 }}>
                    Estos valores los define tu nutricionista. Si necesitas ajustes, contacta con tu profesional.
                  </Text>
                </View>
              </>
            )}

            {savedOk && <Text style={s.savedMsg}>✓ Guardado</Text>}
          </>
        )}

        {/* PLAN — adaptado al rol */}
        <Text style={s.secLabel}>PLAN</Text>
        {profile?.isNutri ? (
          <Card style={{ padding: 2, paddingHorizontal: 16, marginBottom: 12 }}>
            <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
              <Text style={s.rowLabel}>Plan actual</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>
                {nutri.sub?.plan ? nutri.sub.plan.charAt(0).toUpperCase() + nutri.sub.plan.slice(1) : 'Trial'}
              </Text>
            </View>
            <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
              <Text style={s.rowLabel}>Estado</Text>
              <Text style={{ fontSize: 15, color: colors.textPrimary }}>
                {nutri.status === 'trial' ? `Trial · ${nutri.daysLeft}d` : nutri.status === 'active' ? 'Activo' : 'Expirado'}
              </Text>
            </View>
            <View style={[s.dataRow, { borderBottomWidth: 0 }]}>
              <Text style={s.rowLabel}>Pacientes</Text>
              <Text style={{ fontSize: 15, color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{nutri.patientCount}/{nutri.maxPatients}</Text>
            </View>
          </Card>
        ) : (
          <Card style={{ padding: 2, paddingHorizontal: 16, marginBottom: 12 }}>
            <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
              <Text style={s.rowLabel}>Plan actual</Text>
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{sub.plan === 'coach' ? 'Pro + Coach' : sub.plan === 'pro' ? 'Pro' : sub.status === 'trial' ? 'Pro + Coach' : 'Trial'}</Text>
            </View>
            <View style={[s.dataRow, { borderBottomWidth: 0 }]}>
              <Text style={s.rowLabel}>Estado</Text>
              <Text style={{ fontSize: 15, color: colors.textPrimary }}>{sub.status === 'trial' ? `Trial · ${sub.daysLeft}d` : sub.status === 'active' ? 'Activo' : sub.status === 'billing_retry' ? 'Problema de pago' : sub.status === 'cancelled' && sub.expiresAt ? `Activa hasta el ${formatFechaCorta(sub.expiresAt)} · no se renovará` : 'Expirado'}</Text>
            </View>
          </Card>
        )}
        <Touchable style={s.accountRow} onPress={() => setPlanModal(true)}>
          <Text style={s.accountLabel}>Ver detalles del plan</Text>
          <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
        </Touchable>

        {/* VINCULAR NUTRICIONISTA — solo para usuarios, no nutris */}
        {!profile?.isNutri && (
          <>
            <Text style={[s.secLabel, { marginTop: 24 }]}>NUTRICIONISTA</Text>

            {/* Banner: nutri desvinculó */}
            {wasNutriUnlinked && (
              <Card style={{ padding: 16, marginBottom: 12, borderColor: 'rgba(245,165,36,0.3)' }}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                  <Text style={{ fontSize: 18, marginTop: -2 }}>⚠</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 14, color: colors.textPrimary, marginBottom: 4 }}>Nutricionista desvinculado</Text>
                    <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, lineHeight: 17 }}>
                      Tu nutricionista canceló su suscripción. Se te otorgó un trial de 7 días para que puedas seguir usando Crescen mientras decides tu plan.
                    </Text>
                    <Touchable onPress={dismissNutriUnlinked} style={{ marginTop: 10 }}>
                      <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.textFaint }}>Entendido ✕</Text>
                    </Touchable>
                  </View>
                </View>
              </Card>
            )}

            <Card style={{ padding: 2, paddingHorizontal: 16 }}>
              <Touchable style={s.accountRow} onPress={() => setNutriModal(true)}>
                <Text style={s.accountLabel}>Vincular nutricionista</Text>
                <Text style={s.accountAction}>Código</Text>
              </Touchable>
            </Card>
            {isNutriPatient && (
              <Card style={{ marginTop: 14, padding: 16, gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok }} />
                    <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textPrimary }}>Vinculado con nutricionista</Text>
                  </View>
                  <Touchable onPress={() => {
                    Alert.alert(
                      'Desvincularme',
                      'Si te desvinculás, tu nutricionista ya no podrá ver tus datos. Tu plan personal se reactivará.',
                      [
                        { text: 'Cancelar', style: 'cancel' },
                        { text: 'Desvincularme', style: 'destructive', onPress: async () => {
                          try {
                            const res = await authFetch('/functions/v1/nutri-invite', { body: { action: 'self_unlink' } });
                            if (!res) return;
                            refreshSub();
                            setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
                          } catch {}
                        }},
                      ]
                    );
                  }}>
                    <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brand }}>Desvincular</Text>
                  </Touchable>
                </View>
              </Card>
            )}
          </>
        )}

        {/* CUENTA */}
        <Text style={[s.secLabel, { marginTop: 24 }]}>CUENTA</Text>
        <Card style={{ padding: 2, paddingHorizontal: 16 }}>
          <Touchable style={[s.accountRow, s.accountRowBorder]} onPress={() => setPassModal(true)}>
            <Text style={s.accountLabel}>{isOAuthOnly ? 'Establecer contraseña' : 'Contraseña'}</Text>
            <Text style={s.accountAction}>{isOAuthOnly ? 'Crear' : 'Cambiar'}</Text>
          </Touchable>
          <Touchable style={[s.accountRow, { borderBottomWidth: 0 }]} onPress={() => setEmailModal(true)}>
            <Text style={s.accountLabel}>Email</Text>
            <Text style={s.accountAction}>Cambiar</Text>
          </Touchable>
        </Card>

        {/* BIOMETRÍA — solo nativo */}
        {Platform.OS !== 'web' && (
          <Card style={{ padding: 2, paddingHorizontal: 16, marginTop: 14 }}>
            <View style={[s.accountRow, { justifyContent: 'space-between' }]}>
              <Text style={s.accountLabel}>Acceso biométrico</Text>
              <Switch
                value={biometricEnabled}
                onValueChange={async (value) => {
                  if (value) {
                    const hasHw = await LocalAuthentication.hasHardwareAsync();
                    const enrolled = await LocalAuthentication.isEnrolledAsync();
                    if (!hasHw || !enrolled) {
                      Alert.alert('No disponible', 'Configura Face ID o huella en los ajustes de tu dispositivo primero.');
                      return;
                    }
                    const { success } = await LocalAuthentication.authenticateAsync({
                      promptMessage: 'Confirma para activar acceso biométrico',
                    });
                    if (success) {
                      await SecureStore.setItemAsync('crescen_biometric_enabled', 'true');
                      setBiometricEnabled(true);
                    }
                  } else {
                    await SecureStore.deleteItemAsync('crescen_biometric_enabled');
                    setBiometricEnabled(false);
                  }
                }}
                trackColor={{ false: 'rgba(255,255,255,0.1)', true: 'rgba(47,191,113,0.5)' }}
                thumbColor={biometricEnabled ? '#2FBF71' : '#565E6E'}
              />
            </View>
          </Card>
        )}

        {/* AYUDA */}
        <Touchable style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, paddingHorizontal: 4, marginTop: 14 }} onPress={() => Linking.openURL('https://crescen.app/ayuda')}>
          <Text style={{ fontSize: 15, fontWeight: '500', color: colors.textPrimary, fontFamily: 'Inter' }}>Preguntas frecuentes</Text>
          <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
        </Touchable>

        {/* EXPORTAR DATOS — fila neutra, separada de la zona destructiva (no roja) */}
        <Touchable
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, paddingHorizontal: 4, marginTop: 14 }}
          disabled={exporting}
          onPress={async () => {
            if (!user) return;
            setExporting(true);
            try {
              const { json, filename, failedSections } = await buildUserDataExport(user.id, user.email ?? null);
              const shared = await deliverExport(json, filename);
              trackEvent('data_exported', undefined, { failed: failedSections.length });
              if (!shared) {
                Alert.alert('No disponible', 'Tu dispositivo no permite compartir archivos.');
              } else if (failedSections.length > 0) {
                Alert.alert('Exportado con avisos', `No pudimos incluir: ${failedSections.join(', ')}. El resto de tus datos se exportó.`);
              }
            } catch (e) {
              captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'data_export' } });
              Alert.alert('Error', 'No pudimos exportar tus datos. Intenta de nuevo.');
            }
            setExporting(false);
          }}
        >
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={{ fontSize: 15, fontWeight: '500', color: colors.textPrimary, fontFamily: 'Inter' }}>{exporting ? 'Exportando…' : 'Exportar mis datos'}</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted, fontFamily: 'Inter', marginTop: 2 }}>Descarga un archivo JSON con tu información</Text>
          </View>
          <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
        </Touchable>

        {/* DESTRUCTIVOS — mensajes adaptados al rol */}
        <Card style={{ padding: 2, paddingHorizontal: 16, marginTop: 14, borderColor: 'rgba(226,35,26,0.25)' }}>
          <Touchable style={s.dangerRow} onPress={() => setConfirmAction('cerrar')}>
            <Text style={s.dangerText}>Cerrar sesión</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Touchable>
          {/* Cancelar (MercadoPago) — NUNCA en iOS (IAP se gestiona en Apple). Y NUNCA para una
              fila apple_iap en no-iOS: cancel-subscription es de MP y no cancela nada en Apple
              (el usuario creería que canceló y Apple le seguiría cobrando). Nota: sub.paymentChannel
              solo puede ser 'apple_iap' en la tabla B2C `subscriptions`; los planes nutri IAP se
              escriben en `nutri_subscriptions` (sin payment_channel), así que sub.paymentChannel
              nunca vale 'apple_iap' para un nutri → no hace falta gatear por isNutri. */}
          {Platform.OS !== 'ios' && sub.paymentChannel !== 'apple_iap' && (
          <Touchable style={s.dangerRow} onPress={() => setCancelModal(true)}>
            <Text style={s.dangerText}>{profile?.isNutri ? 'Cancelar plan nutricionista' : 'Cancelar suscripción'}</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Touchable>
          )}
          <Touchable style={[s.dangerRow, { borderBottomWidth: 0 }]} onPress={() => setDeleteModal(true)}>
            <Text style={s.dangerText}>Eliminar cuenta</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Touchable>
        </Card>

        {/* AYUDA */}
        <Text style={[s.secLabel, { marginTop: 24 }]}>AYUDA</Text>
        <Touchable style={s.feedbackRow} onPress={() => setFeedbackModal(true)}>
          <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.5A8 8 0 1 1 21 12z" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          <Text style={{ fontSize: 15, color: colors.textPrimary }}>Enviar feedback o reportar problema</Text>
        </Touchable>

        {/* Calificar — solo nativo (no aplica en web) */}
        {Platform.OS !== 'web' && (
          <Touchable style={[s.feedbackRow, { marginTop: 12 }]} onPress={rateApp}>
            <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            <Text style={{ fontSize: 15, color: colors.textPrimary }}>Calificar Crescen</Text>
          </Touchable>
        )}

        {/* Legal */}
        <View style={s.legalSection}>
          <Text style={s.sectionTitle}>AYUDA Y LEGAL</Text>
          <View style={s.legalCard}>
            <Touchable style={[s.accountRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]} onPress={onOpenPrivacy}>
              <Text style={s.accountLabel}>Política de privacidad</Text>
              <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
            </Touchable>
            <Touchable style={s.accountRow} onPress={onOpenTerms}>
              <Text style={s.accountLabel}>Términos de uso</Text>
              <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
            </Touchable>
          </View>
        </View>

        {/* Version — build number only exists on native; omit the empty parens on web */}
        <View style={{ alignItems: 'center', marginTop: 20 }}>
          <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }}>
            {(() => {
              const version = Constants.expoConfig?.version ?? '?';
              const build = Platform.OS === 'ios'
                ? Constants.expoConfig?.ios?.buildNumber
                : Platform.OS === 'android'
                  ? Constants.expoConfig?.android?.versionCode
                  : null;
              return build != null ? `v${version} (${build})` : `v${version}`;
            })()}
          </Text>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>
      </ScrollIntoViewContext.Provider>
      </KeyboardAvoidingView>

      {/* Password modal */}
      <BottomSheetModal name="config-password" visible={passModal} onClose={() => setPassModal(false)} avoidKeyboard>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cambiar contraseña</Text>
              <Touchable onPress={() => { setPassModal(false); setNewPass(''); setNewPassRepeat(''); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <Text style={s.modalLabel}>NUEVA CONTRASEÑA</Text>
            <TextInput style={s.modalInput} value={newPass} onChangeText={setNewPass} placeholder="Mínimo 6 caracteres" placeholderTextColor={colors.textFaint} secureTextEntry />
            <Text style={s.modalLabel}>REPETIR NUEVA</Text>
            <TextInput style={s.modalInput} value={newPassRepeat} onChangeText={setNewPassRepeat} placeholder="Repetí la contraseña" placeholderTextColor={colors.textFaint} secureTextEntry />
            <PrimaryButton label="Guardar contraseña" onPress={async () => {
              if (newPass.length < 6 || newPass !== newPassRepeat) return;
              const { error } = await supabase.auth.updateUser({ password: newPass });
              if (!error) {
                setPassModal(false); setNewPass(''); setNewPassRepeat('');
                setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
              }
            }} />
      </BottomSheetModal>

      {/* Email modal */}
      <BottomSheetModal name="config-email" visible={emailModal} onClose={() => setEmailModal(false)} avoidKeyboard>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cambiar email</Text>
              <Touchable onPress={() => { setEmailModal(false); setNewEmail(''); setEmailConfirmPass(''); setEmailError(null); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 11, color: colors.textFaint }}>ACTUAL</Text>
              <View style={{ backgroundColor: colors.brandBlue + '22', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                <Text style={{ fontSize: 12, color: colors.brandBlue }}>{user?.email}</Text>
              </View>
            </View>

            {isOAuthOnly && (
              <Text style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 16, lineHeight: 18 }}>
                {oauthProviderLabel
                  ? `Seguirás iniciando sesión con ${oauthProviderLabel}. Este correo se usa para notificaciones.`
                  : 'Seguirás iniciando sesión con tu proveedor actual. Este correo se usa para notificaciones.'}
              </Text>
            )}

            <Text style={s.modalLabel}>NUEVO EMAIL</Text>
            <TextInput style={s.modalInput} value={newEmail} onChangeText={(v) => { setNewEmail(v); setEmailError(null); }} placeholder="tu@nuevo-email.com" placeholderTextColor={colors.textFaint} keyboardType="email-address" autoCapitalize="none" />

            {!isOAuthOnly && (
              <>
                <Text style={s.modalLabel}>CONTRASEÑA PARA CONFIRMAR</Text>
                <TextInput style={s.modalInput} value={emailConfirmPass} onChangeText={(v) => { setEmailConfirmPass(v); setEmailError(null); }} placeholder="Tu contraseña actual" placeholderTextColor={colors.textFaint} secureTextEntry />
              </>
            )}

            {emailError && <Text style={{ fontSize: 12, color: colors.brand, marginBottom: 12 }}>{emailError}</Text>}
            {!emailError && <Text style={{ fontSize: 11, color: colors.textFaint, marginBottom: 16 }}>Te enviaremos un link de verificación al nuevo email.</Text>}
            <PrimaryButton label="Guardar email" onPress={async () => {
              setEmailError(null);
              if (!newEmail.includes('@')) { setEmailError('Ingresa un email válido.'); return; }

              if (!isOAuthOnly) {
                // Validate password before changing email (pending full implementation)
                if (!emailConfirmPass.trim()) { setEmailError('Ingresa tu contraseña para confirmar.'); return; }
                const { error: passErr } = await supabase.auth.signInWithPassword({ email: user?.email ?? '', password: emailConfirmPass });
                if (passErr) { setEmailError('Contraseña incorrecta.'); return; }
              }

              const { error } = await supabase.auth.updateUser({ email: newEmail });
              if (error) { setEmailError(error.message); return; }
              setEmailModal(false); setNewEmail(''); setEmailConfirmPass(''); setEmailError(null);
              setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
            }} />
      </BottomSheetModal>

      {/* Feedback modal */}
      <BottomSheetModal name="config-feedback" visible={feedbackModal} onClose={() => { setFeedbackModal(false); setFeedbackMsg(''); setFeedbackSent(false); }} avoidKeyboard>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Enviar feedback</Text>
              <Touchable onPress={() => { setFeedbackModal(false); setFeedbackMsg(''); setFeedbackSent(false); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            {feedbackSent ? (
              <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                <Text style={{ fontSize: 36, marginBottom: 12, color: colors.ok }}>✓</Text>
                <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary }}>¡Enviado!</Text>
                <Text style={{ fontSize: 13, color: colors.textMuted, marginTop: 6 }}>Gracias por tu feedback.</Text>
              </View>
            ) : (
              <>
                {[
                  { key: 'problema' as const, icon: '⚙', label: 'Reportar un problema' },
                  { key: 'mejora' as const, icon: '◇', label: 'Sugerir una mejora' },
                  { key: 'conexion' as const, icon: '↗', label: 'Problema de conexión' },
                ].map(opt => (
                  <Touchable key={opt.key} onPress={() => setFeedbackType(opt.key)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Text style={{ fontSize: 14, color: colors.textMuted }}>{opt.icon}</Text>
                      <Text style={{ fontSize: 15, color: colors.textPrimary }}>{opt.label}</Text>
                    </View>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: feedbackType === opt.key ? colors.brand : colors.textFaint, alignItems: 'center', justifyContent: 'center' }}>
                      {feedbackType === opt.key && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand }} />}
                    </View>
                  </Touchable>
                ))}
                <TextInput style={[s.modalInput, { height: 100, textAlignVertical: 'top', marginTop: 16 }]} value={feedbackMsg} onChangeText={setFeedbackMsg} placeholder="Cuéntanos qué pasó..." placeholderTextColor={colors.textFaint} multiline />
                <PrimaryButton label={feedbackLoading ? 'Enviando...' : 'Enviar'} disabled={!feedbackMsg.trim() || feedbackLoading} onPress={async () => {
                  if (!feedbackMsg.trim()) return;
                  setFeedbackLoading(true);
                  try {
                    const catMap = { problema: 'bug', mejora: 'feedback', conexion: 'reconexion' } as const;
                    await authFetch('/functions/v1/send-feedback', {
                      body: { message: feedbackMsg.trim(), category: catMap[feedbackType], context: { whoopStatus, plan: sub.plan } },
                    });
                    setFeedbackSent(true);
                    setTimeout(() => { setFeedbackModal(false); setFeedbackSent(false); setFeedbackMsg(''); }, 2000);
                  } catch (e) {
                    // Report + tell the user: they wrote text and it was lost. Do NOT mark
                    // as sent (that would be a false confirmation); keep the modal open so
                    // they can retry without losing what they typed.
                    captureError(e instanceof Error ? e : new Error(String(e)), {
                      level: 'warning', tags: { source: 'send_feedback' },
                    });
                    Alert.alert('No se pudo enviar', 'Revisa tu conexión e intenta de nuevo. Tu mensaje no se perdió.');
                  }
                  setFeedbackLoading(false);
                }} />
              </>
            )}
      </BottomSheetModal>
      <BottomSheetModal name="config-plan" visible={planModal} onClose={() => setPlanModal(false)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Tu plan</Text>
              <Touchable onPress={() => setPlanModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            {profile?.isNutri ? (
              <>
                <Card style={{ padding: 14, marginBottom: 16 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>
                      {nutri.sub?.plan ? nutri.sub.plan.charAt(0).toUpperCase() + nutri.sub.plan.slice(1) : 'Starter'}
                    </Text>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: nutri.status === 'active' ? colors.ok : nutri.status === 'trial' ? colors.brandBlue : colors.brand, fontFamily: 'JetBrains Mono' }}>
                      {nutri.status === 'trial' ? `Trial · ${nutri.daysLeft}d` : nutri.status === 'active' ? 'Activo' : 'Expirado'}
                    </Text>
                  </View>
                  <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 4 }}>Plan nutricionista</Text>
                </Card>
                <View style={{ gap: 0 }}>
                  {(nutri.status === 'active' ? [
                    { label: 'Pacientes', value: `${nutri.patientCount}/${nutri.maxPatients}` },
                    { label: 'Inicio', value: nutri.sub?.started_at ? nutri.sub.started_at.split('T')[0] : '—' },
                    { label: 'Próx. facturación', value: nutri.sub?.expires_at ? nutri.sub.expires_at.split('T')[0] : '—' },
                  ] : [
                    { label: 'Pacientes', value: `${nutri.patientCount}/${nutri.maxPatients}` },
                    { label: 'Inicio', value: nutri.sub?.started_at ? nutri.sub.started_at.split('T')[0] : '—' },
                    { label: 'Expira', value: nutri.sub?.expires_at ? nutri.sub.expires_at.split('T')[0] : '—' },
                  ]).map((row, i) => (
                    <View key={row.label} style={[s.dataRow, i < 2 && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                      <Text style={s.rowLabel}>{row.label}</Text>
                      <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{row.value}</Text>
                    </View>
                  ))}
                </View>
                {(nutri.status === 'trial' || nutri.status === 'expired') && onOpenPaywall && (
                  <View style={{ marginTop: 16 }}>
                    <PrimaryButton label="Suscripción" onPress={() => { setPlanModal(false); onOpenPaywall(); }} />
                  </View>
                )}
                {nutri.status === 'active' && Platform.OS === 'ios' && (
                  <View style={{ marginTop: 16 }}>
                    <PrimaryButton label="Gestionar suscripción" onPress={() => { setPlanModal(false); Linking.openURL('itms-apps://apps.apple.com/account/subscriptions'); }} />
                  </View>
                )}
              </>
            ) : (
              <>
            <Card style={{ padding: 14, marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{sub.plan === 'coach' ? 'Pro + Coach' : sub.plan === 'pro' ? 'Pro' : 'Pro + Coach'}</Text>
                <Text style={{ fontSize: 14, fontWeight: '600', color: sub.status === 'active' ? colors.ok : sub.status === 'trial' ? colors.brandBlue : colors.brand, fontFamily: 'JetBrains Mono' }}>
                  {sub.status === 'trial' ? `Trial · ${sub.daysLeft}d` : sub.status === 'active' ? 'Activo' : 'Expirado'}
                </Text>
              </View>
              <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 4 }}>Plan personal</Text>
            </Card>
            <View style={{ gap: 0 }}>
              {(sub.status === 'active' ? [
                { label: 'Inicio', value: sub.startedAt ? sub.startedAt.split('T')[0] : '—' },
                { label: 'Próx. facturación', value: sub.nextBillingAt ? sub.nextBillingAt.split('T')[0] : sub.expiresAt ? sub.expiresAt.split('T')[0] : '—' },
              ] : [
                { label: 'Inicio', value: sub.startedAt ? utcToLocalDateKey(sub.startedAt) : user?.created_at ? utcToLocalDateKey(user.created_at) : '—' },
                { label: 'Expira', value: sub.expiresAt ? utcToLocalDateKey(sub.expiresAt) : (() => { const start = sub.startedAt || user?.created_at; if (!start) return '—'; const d = new Date(start); d.setDate(d.getDate() + 7); return utcToLocalDateKey(d.toISOString()); })() },
              ]).map((row, i) => (
                <View key={row.label} style={[s.dataRow, i < 1 && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                  <Text style={s.rowLabel}>{row.label}</Text>
                  <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{row.value}</Text>
                </View>
              ))}
            </View>
            <View style={{ marginTop: 16 }}>
              {sub.status === 'trial' && onOpenPaywall ? (
                <PrimaryButton label="Suscripción" onPress={() => { setPlanModal(false); onOpenPaywall(); }} />
              ) : sub.paymentChannel === 'apple_iap' && Platform.OS !== 'ios' ? (
                // Plan Apple visto desde Android/web: itms-apps:// no resuelve fuera de iOS.
                // Bloque informativo (no advertencia) con dónde gestionarlo. appleid.apple.com sí es tappable acá.
                <Card style={{ padding: 14, gap: 6 }}>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Tu plan se gestiona en Apple</Text>
                  <Text style={{ fontSize: 13, color: colors.textSecondary, lineHeight: 19, fontFamily: 'Inter' }}>
                    Lo contrataste con tu ID de Apple. Para cambiarlo o cancelarlo, entra desde un iPhone o iPad en Ajustes → tu nombre → Suscripciones, o en{' '}
                    <Text style={{ color: colors.brandBlue }} onPress={() => Linking.openURL('https://appleid.apple.com')}>appleid.apple.com</Text>.
                  </Text>
                </Card>
              ) : sub.paymentChannel === 'apple_iap' || Platform.OS === 'ios' ? (
                <PrimaryButton label="Gestionar suscripción" onPress={() => { setPlanModal(false); Linking.openURL('itms-apps://apps.apple.com/account/subscriptions'); }} />
              ) : (
                <PrimaryButton label="Gestionar en crescen.app" onPress={() => { setPlanModal(false); checkout('coach'); }} />
              )}
            </View>
              </>
            )}
            {Platform.OS === 'ios' && (
              <Touchable style={{ marginTop: 16, alignItems: 'center', paddingVertical: 12 }} onPress={async () => {
                try {
                  const iapLib = require('react-native-iap');
                  try { await iapLib.syncIOS(); } catch {}
                  const allSkus = profile?.isNutri
                    ? ['crescen_nutri_pro_monthly', 'crescen_nutri_growth_monthly', 'crescen_nutri_starter_monthly']
                    : ['crescen_pro_coach_monthly', 'crescen_pro_monthly'];
                  let foundSku: string | null = null;
                  for (const sku of allSkus) {
                    try {
                      const r = await iapLib.validateReceipt(sku);
                      if (r && r.isValid) { foundSku = sku; break; }
                    } catch {}
                  }
                  if (!foundSku) {
                    const { Alert } = require('react-native');
                    Alert.alert('Sin compras', 'No se encontraron suscripciones activas en tu cuenta Apple.');
                    return;
                  }
                  let jws: string | null = null;
                  try { jws = await iapLib.getTransactionJwsIOS(foundSku); } catch {}
                  if (!jws) { try { const tx = await iapLib.latestTransactionIOS(foundSku); jws = tx?.purchaseToken || null; } catch {} }
                  if (!jws) { const { Alert } = require('react-native'); Alert.alert('Error', 'No se pudo obtener el recibo.'); return; }
                  const res = await authFetch('/functions/v1/iap-validate-receipt', { body: { jws, productId: foundSku } });
                  if (!res) { const { Alert } = require('react-native'); Alert.alert('Error', 'Sesión expirada'); return; }
                  const data = await res.json();
                  if (data.ok && data.active !== false) { setPlanModal(false); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }
                  else { const { Alert } = require('react-native'); Alert.alert('Error', data.error || 'No se encontró suscripción activa'); }
                } catch { const { Alert } = require('react-native'); Alert.alert('Error', 'Error al restaurar compras'); }
              }}>
                <Text style={{ fontSize: 14, color: colors.textMuted, fontFamily: 'Inter' }}>Restaurar compras</Text>
              </Touchable>
            )}
      </BottomSheetModal>

      {/* Cancel subscription modal */}
      <BottomSheetModal name="config-cancel-sub" visible={cancelModal} onClose={() => setCancelModal(false)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cancelar suscripción</Text>
              <Touchable onPress={() => setCancelModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20 }}>
              Tu suscripción se mantendrá activa hasta el final del período ya pagado. No se realizará el próximo cobro.{'\n\n'}Puedes reactivar en cualquier momento desde esta misma pantalla.
            </Text>
            <PrimaryButton label="Confirmar cancelación" onPress={async () => {
              try {
                const res = await authFetch('/functions/v1/cancel-subscription', {});
                if (!res) return;
                const data = await res.json();
                if (data.ok) {
                  setCancelModal(false);
                  setSavedOk(true); setTimeout(() => setSavedOk(false), 3000);
                }
              } catch {}
            }} />
      </BottomSheetModal>

      {/* Logout confirmation modal */}
      <BottomSheetModal name="config-logout" visible={confirmAction === 'cerrar'} onClose={() => setConfirmAction(null)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cerrar sesión</Text>
              <Touchable onPress={() => setConfirmAction(null)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20 }}>
              ¿Seguro que quieres cerrar sesión? Tendrás que volver a ingresar tu email y contraseña para acceder.
            </Text>
            <PrimaryButton label="Cerrar sesión" onPress={() => { setConfirmAction(null); signOut(); }} />
      </BottomSheetModal>

      {/* Delete account modal */}
      <BottomSheetModal name="config-delete-account" visible={deleteModal} onClose={() => setDeleteModal(false)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Eliminar cuenta</Text>
              <Touchable onPress={() => setDeleteModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 8 }}>
              Esta acción es irreversible. Se eliminarán:
            </Text>
            <View style={{ marginBottom: 20, gap: 6 }}>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Tu perfil y datos personales</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Historial de comidas y progreso</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Conexión a wearable</Text>
              {Platform.OS === 'ios' ? (
                <Text style={{ fontSize: 13, color: colors.warn }}>• Suscripción: debes cancelarla manualmente en Ajustes → Apple ID → Suscripciones</Text>
              ) : (
                <Text style={{ fontSize: 13, color: colors.textMuted }}>• Suscripción activa (se cancela)</Text>
              )}
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Composición corporal e informes</Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', marginBottom: 20 }}>
              No podrás recuperar estos datos después de eliminar.
            </Text>
            <PrimaryButton label={deleteLoading ? 'Eliminando...' : 'Eliminar cuenta'} disabled={deleteLoading} onPress={async () => {
              setDeleteLoading(true);
              try {
                const res = await authFetch('/functions/v1/delete-account', {});
                if (!res) {
                  // authFetch returned null — session dead, can't proceed
                  Alert.alert('Error', 'Tu sesión expiró. Volvé a iniciar sesión e intentá de nuevo.');
                  setDeleteLoading(false);
                  setDeleteModal(false);
                  return;
                }
                const data = await res.json();
                if (data.ok) {
                  // Account deleted server-side — clean local data before signing out
                  if (user) {
                    // Clean per-user SecureStore keys
                    const secureKeys = [
                      'whoop_tokens', 'whoop_client_id', 'whoop_client_secret',
                      `crescen_hc_last_data_${user.id}`,
                      `crescen_whoop_last_data_${user.id}`,
                      'crescen_wearable_source', 'crescen_wearable_brand',
                      'crescen_biometric_enabled',
                    ];
                    for (const k of secureKeys) {
                      try { await SecureStore.deleteItemAsync(k); } catch {}
                    }
                    // Clean AsyncStorage caches
                    try { const { clearUserCache } = require('../lib/offlineCache'); await clearUserCache(user.id); } catch {}
                  }
                  // Clean web localStorage
                  if (Platform.OS === 'web') {
                    Object.keys(localStorage)
                      .filter(k => k.includes('whoop') || k.includes('crescen') || k.includes('sb-'))
                      .forEach(k => localStorage.removeItem(k));
                  }
                  await signOut();
                } else {
                  // Server returned an error — show it to user
                  Alert.alert('Error', data.error || 'No pudimos eliminar tu cuenta. Intentá de nuevo.');
                }
              } catch (e) {
                console.error('Delete account error:', e);
                Alert.alert('Error', 'No pudimos eliminar tu cuenta. Intentá de nuevo.');
              }
              setDeleteLoading(false);
              setDeleteModal(false);
            }} />
      </BottomSheetModal>

      {/* Origin selection modal — fuente de calorías */}
      <BottomSheetModal name="config-origin" visible={originModal} onClose={() => setOriginModal(false)}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <Text style={s.modalTitle}>Fuente de calorías</Text>
          <Touchable onPress={() => setOriginModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
        </View>
        <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19, marginBottom: 16, fontFamily: 'Inter' }}>
          {originConflict && originConflict.length > 1
            ? 'Hay más de una app enviando calorías a Health Connect. Elige cuál corresponde a tu wearable para no contarlas dos veces.'
            : 'Elige la app de tu wearable que escribe en Health Connect.'}
        </Text>
        {/* Options: detected origins (if conflict) or current + auto */}
        {(originConflict && originConflict.length > 1 ? originConflict : (profile?.wearableDataOrigin ? [profile.wearableDataOrigin] : [])).map((pkg) => (
          <Touchable
            key={pkg}
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}
            onPress={async () => {
              saveProfile({ ...profile!, wearableDataOrigin: pkg, wearableModel: BRAND_BY_PACKAGE[pkg] || pkg });
              setOriginModal(false);
            }}
          >
            <Text style={{ fontSize: 15, color: colors.textPrimary, fontFamily: 'Inter' }}>{BRAND_BY_PACKAGE[pkg] || pkg}</Text>
            {profile?.wearableDataOrigin === pkg && <Text style={{ fontSize: 14, color: colors.ok }}>✓</Text>}
          </Touchable>
        ))}
        {/* Option: auto-detect (clear filter) */}
        <Touchable
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 }}
          onPress={async () => {
            saveProfile({ ...profile!, wearableDataOrigin: undefined, wearableModel: undefined });
            setOriginModal(false);
          }}
        >
          <Text style={{ fontSize: 15, color: colors.textPrimary, fontFamily: 'Inter' }}>Detectar automáticamente</Text>
          {!profile?.wearableDataOrigin && <Text style={{ fontSize: 14, color: colors.ok }}>✓</Text>}
        </Touchable>
      </BottomSheetModal>

      {/* Nutri vinculacion modal */}
      <BottomSheetModal name="config-nutri-link" visible={nutriModal} onClose={() => { setNutriModal(false); setNutriCode(''); setNutriResult(null); }} avoidKeyboard>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Vincular nutricionista</Text>
              <Touchable onPress={() => { setNutriModal(false); setNutriCode(''); setNutriResult(null); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Touchable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 16 }}>
              Ingresa el código de 6 caracteres que te dio tu nutricionista.
            </Text>
            <TextInput
              style={[s.modalInput, { textAlign: 'center', fontSize: 20, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 4 }]}
              value={nutriCode}
              onChangeText={(v) => setNutriCode(v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              placeholder="CÓDIGO"
              placeholderTextColor={colors.textFaint}
              maxLength={6}
              autoCapitalize="characters"
            />
            {nutriResult && <Text style={{ fontSize: 13, color: nutriResult.startsWith('✓') ? colors.ok : colors.brand, textAlign: 'center', marginBottom: 12 }}>{nutriResult}</Text>}
            <PrimaryButton label={nutriLoading ? 'Vinculando...' : 'Vincular'} disabled={nutriCode.length !== 6 || nutriLoading} onPress={async () => {
              setNutriLoading(true); setNutriResult(null);
              try {
                const res = await authFetch('/functions/v1/nutri-invite', { body: { action: 'redeem', code: nutriCode } });
                if (!res) { setNutriResult('Sesión expirada'); setNutriLoading(false); return; }
                const data = await res.json();
                if (data.ok) {
                  setNutriResult('✓ Vinculado con tu nutricionista');
                  refreshSub();
                  // Alert user if they need to cancel Apple subscription manually
                  if (data.apple_needs_cancel && Platform.OS === 'ios') {
                    Alert.alert(
                      'Cancela tu suscripción Apple',
                      'Tu nutricionista cubre tu plan. Para evitar doble cobro, cancela tu suscripción en Ajustes > Apple ID > Suscripciones.',
                      [{ text: 'Entendido' }]
                    );
                  }
                  setTimeout(() => { setNutriModal(false); setNutriCode(''); setNutriResult(null); }, 2000);
                } else {
                  setNutriResult(data.error || 'Error al vincular');
                }
              } catch { setNutriResult('Error de conexión'); }
              setNutriLoading(false);
            }} />
      </BottomSheetModal>
    </View>
  );
}

function RangeRow({ balanceMin, balanceMax, setBalanceMin, setBalanceMax, onSave }: { balanceMin: string; balanceMax: string; setBalanceMin: (v: string) => void; setBalanceMax: (v: string) => void; onSave: () => void }) {
  const [editing, setEditing] = useState(false);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  return (
    <View ref={fieldRef} collapsable={false} style={s.rangeRow}>
      <Text style={s.rowLabel}>Rango objetivo</Text>
      {editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput style={s.rangeInput} value={balanceMin} onChangeText={setBalanceMin} keyboardType="numeric" autoFocus />
          <Text style={{ color: colors.textFaint }}>–</Text>
          <TextInput style={s.rangeInput} value={balanceMax} onChangeText={setBalanceMax} onBlur={() => { setEditing(false); clearActiveField(); onSave(); }} keyboardType="numeric" />
          <Text style={{ fontSize: 13, color: colors.textMuted }}>%</Text>
        </View>
      ) : (
        <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={s.valDisplay}>{balanceMin}–{balanceMax}%</Text>
          <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
        </Touchable>
      )}
    </View>
  );
}

function ProtRow({ protGoal, setProtGoal, onSave, weight }: { protGoal: string; setProtGoal: (v: string) => void; onSave: () => void; weight: string }) {
  const [editing, setEditing] = useState(false);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  const protGoalNum = parseInt(protGoal) || 0;
  const weightNum = parseFloat(weight) || 0;
  const gKg = weightNum > 0 ? (protGoalNum / weightNum).toFixed(1) : '—';
  // Warn on implausible values
  const showWarn = protGoalNum > 0 && (protGoalNum < 30 || protGoalNum > 400);
  return (
    <View ref={fieldRef} collapsable={false} style={[s.dataRow, { borderBottomWidth: 0, flexDirection: 'column', alignItems: 'flex-start' }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%' }}>
        <Text style={s.rowLabel}>Proteína</Text>
        {editing ? (
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
            <TextInput style={[s.valInput, { width: 50 }]} value={protGoal} onChangeText={setProtGoal} onBlur={() => { setEditing(false); clearActiveField(); onSave(); }} keyboardType="numeric" autoFocus />
            <Text style={s.unit}> g/día</Text>
          </View>
        ) : (
          <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text style={s.valDisplay}>{protGoal} g/día</Text>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
          </Touchable>
        )}
      </View>
      <Text style={{ fontSize: 12, color: colors.textFaint, marginTop: 4, fontFamily: 'JetBrains Mono' }}>= {gKg} g/kg con {weight} kg</Text>
      {showWarn && <Text style={{ fontSize: 11, color: colors.warn, marginTop: 4, fontFamily: 'Inter' }}>⚠ Valor inusual — verifica que sean gramos totales por día</Text>}
    </View>
  );
}

function CarbGoalRow({ carbGoal, setCarbGoal, onSave, weight }: { carbGoal: string; setCarbGoal: (v: string) => void; onSave: () => void; weight: string }) {
  const [editing, setEditing] = useState(false);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  const carbGoalNum = parseInt(carbGoal) || 0;
  const weightNum = parseFloat(weight) || 0;
  const gKg = weightNum > 0 && carbGoalNum > 0 ? (carbGoalNum / weightNum).toFixed(1) : '—';
  return (
    <View ref={fieldRef} collapsable={false} style={[s.dataRow, { borderBottomWidth: 0, flexDirection: 'column', alignItems: 'flex-start' }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%' }}>
        <Text style={s.rowLabel}>Carbohidratos</Text>
        {editing ? (
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
            <TextInput style={[s.valInput, { width: 50 }]} value={carbGoal} onChangeText={setCarbGoal} onBlur={() => { setEditing(false); clearActiveField(); onSave(); }} keyboardType="numeric" autoFocus placeholder="—" placeholderTextColor={colors.textFaint} />
            <Text style={s.unit}> g/día</Text>
          </View>
        ) : (
          <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text style={s.valDisplay}>{carbGoal || '—'} g/día</Text>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
          </Touchable>
        )}
      </View>
      {carbGoalNum > 0 && <Text style={{ fontSize: 12, color: colors.textFaint, marginTop: 4, fontFamily: 'JetBrains Mono' }}>= {gKg} g/kg con {weight} kg</Text>}
      {!carbGoal && <Text style={{ fontSize: 11, color: colors.textMuted, marginTop: 4, fontFamily: 'Inter' }}>Opcional — define un objetivo para ver la barra en Hoy</Text>}
    </View>
  );
}

function MacroRangeRow({ label, rangeMin, rangeMax, setRangeMin, setRangeMax, onSave }: { label: string; rangeMin: string; rangeMax: string; setRangeMin: (v: string) => void; setRangeMax: (v: string) => void; onSave: () => void }) {
  const [editing, setEditing] = useState(false);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  const handleDone = () => { setEditing(false); clearActiveField(); onSave(); };
  return (
    <View ref={fieldRef} collapsable={false} style={[s.dataRow, { borderBottomWidth: 0 }]}>
      <Text style={[s.rowLabel, { flex: 1 }]}>{label}</Text>
      {editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <TextInput style={[s.valInput, { width: 44 }]} value={rangeMin} onChangeText={setRangeMin} keyboardType="numeric" maxLength={3} autoFocus />
          <Text style={s.unit}>–</Text>
          <TextInput style={[s.valInput, { width: 44 }]} value={rangeMax} onChangeText={setRangeMax} onBlur={handleDone} keyboardType="numeric" maxLength={3} />
          <Text style={s.unit}>%</Text>
        </View>
      ) : (
        <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
          <Text style={s.valDisplay}>{rangeMin}–{rangeMax}%</Text>
          <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
        </Touchable>
      )}
    </View>
  );
}

function PillEdit({ value, unit, prominent, onSave, renderEdit }: { value: string; unit?: string; prominent?: boolean; onSave: () => void; renderEdit: (done: () => void, onBlur: () => void, onFocus: () => void) => React.ReactNode }) {
  const [editing, setEditing] = useState(false);
  const blurTimer = React.useRef<any>(null);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  const done = () => { if (blurTimer.current) clearTimeout(blurTimer.current); setEditing(false); clearActiveField(); onSave(); };
  const handleBlur = () => { blurTimer.current = setTimeout(done, 150); };
  const handleFocus = () => { if (blurTimer.current) { clearTimeout(blurTimer.current); blurTimer.current = null; } };
  // fieldRef lives on an ALWAYS-mounted wrapper that tightly wraps ONLY this pill
  // (display + edit share it). Previously the ref was on the edit-only View, which
  // didn't exist yet at press time (setEditing is queued), so measureInWindow found
  // null and the scroll never ran. The wrapper is inline-sized (alignSelf) so it spans
  // just the pill, not the surrounding row — measuring the right target.
  return (
    <View ref={fieldRef} collapsable={false} style={{ alignSelf: 'flex-end' }}>
      {editing ? (
        renderEdit(done, handleBlur, handleFocus)
      ) : (
        <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={s.pill}>
          <Text style={s.pillText} maxFontSizeMultiplier={1.2}>{value}</Text>
          {unit && <Text style={s.pillUnit} maxFontSizeMultiplier={1.2}>{unit}</Text>}
          <Text style={s.pillEdit}>✎</Text>
        </Touchable>
      )}
    </View>
  );
}

function DataRow({ label, value, unit, onChange, onBlur, border, last, validate }: { label: string; value: string; unit: string; onChange: (v: string) => void; onBlur: () => void; border?: boolean; last?: boolean; validate?: (v: string) => string | null }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fieldRef = useRef<View>(null);
  const { registerActiveField, clearActiveField } = useContext(ScrollIntoViewContext);
  return (
    <View ref={fieldRef} collapsable={false} style={[s.dataRow, !last && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
      <View style={{ flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={s.rowLabel}>{label}</Text>
          <Touchable onPress={() => { setEditing(true); registerActiveField(fieldRef); }} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            {editing ? (
              <TextInput style={s.valInput} value={value} onChangeText={(v) => { onChange(v); setError(null); }} onBlur={() => {
                setEditing(false);
                clearActiveField();
                if (validate) {
                  const err = validate(value);
                  setError(err);
                  if (err) return; // Don't save invalid value
                }
                onBlur();
              }} keyboardType="decimal-pad" autoFocus />
            ) : (
              <>
                <Text style={s.valDisplay}>{value}</Text>
                <Text style={s.unit}>{unit}</Text>
                <Text style={{ fontSize: 12, color: colors.textFaint, marginLeft: 4 }}>✎</Text>
              </>
            )}
            {editing && <Text style={s.unit}> {unit}</Text>}
          </Touchable>
        </View>
        {error && <Text style={{ fontSize: 11, color: colors.brand, marginTop: 4, fontFamily: 'Inter' }}>{error}</Text>}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  header: { flexDirection: 'row', alignItems: 'center', padding: 18 },
  back: { fontSize: 15, color: colors.brand, fontWeight: '600' },
  headerTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  content: { padding: 18, paddingTop: 6, gap: 0 },

  secLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginBottom: 9, marginTop: 18, fontFamily: 'JetBrains Mono' },

  profileCard: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, paddingHorizontal: 16 },
  profileAvatar: { width: 46, height: 46, borderRadius: 23, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 16, fontWeight: '800', color: colors.white },
  profileName: { fontSize: 17, fontWeight: '700', color: colors.textPrimary },

  row: { flexDirection: 'row', alignItems: 'center', gap: 11, padding: 16 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.textFaint },

  dataRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingVertical: 14 },
  rowLabel: { fontSize: 15, color: colors.textSecondary },
  valInput: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, textAlign: 'right', minWidth: 44, fontFamily: 'JetBrains Mono' },
  valDisplay: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' },
  unit: { fontSize: 12, color: colors.textMuted },

  rangeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  rangeInput: { width: 50, height: 38, backgroundColor: colors.bgInput, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, textAlign: 'center', fontSize: 15, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono', paddingHorizontal: 4 },

  // Pills (editable value controls)
  pill: { flexDirection: 'row', alignItems: 'baseline', gap: 4 },
  pillProminent: {},
  pillText: { fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textPrimary },
  pillTextProminent: {},
  pillUnit: { fontSize: 13, color: colors.textMuted, fontWeight: '400' },
  pillEdit: { fontSize: 12, color: colors.textFaint, marginLeft: 6 },
  pillInput: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, textAlign: 'center', fontFamily: 'JetBrains Mono', backgroundColor: colors.bgInput, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 8, paddingHorizontal: 4, paddingVertical: 4 },

  savedMsg: { textAlign: 'center', fontSize: 13, color: colors.ok, marginTop: 8, fontWeight: '600' },

  accountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 15 },
  accountRowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  accountLabel: { fontSize: 15, color: colors.textPrimary },
  accountAction: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },

  dangerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  dangerText: { fontSize: 15, fontWeight: '600', color: colors.brand },

  feedbackRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 16 },

  legalSection: { marginTop: 20 },
  legalCard: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: 16, paddingHorizontal: 16 },
  sectionTitle: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 8 },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: colors.bgCard, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 24, paddingTop: 14, maxHeight: '85%' },
  modalGrabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.18)', alignSelf: 'center', marginBottom: 16 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary },
  modalLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 8, marginTop: 4 },
  modalInput: { backgroundColor: colors.bgInput, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 13, color: colors.textPrimary, fontSize: 15, padding: 14, marginBottom: 14 },
});
