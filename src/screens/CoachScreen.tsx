import React, { useState, useRef, useEffect } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { Touchable } from '../ui/Touchable';
import { colors, radius, space } from '../theme';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useAppStorage } from '../hooks/useAppStorage';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { useHealthKitShared } from '../hooks/useHealthKit';
import { useFoodLogProvider } from '../providers/FoodLogProvider';
import { useSubscription } from '../hooks/useSubscription';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { useAuth } from '../hooks/useAuth';
import { useSummaryService } from '../hooks/useSummaryService';
import { supabase } from '../lib/supabaseClient';
import { authFetch } from '../lib/authFetch';
import { captureError } from '../lib/sentry';
import { isNetworkError } from '../lib/isNetworkError';
import { MarkdownText } from '../ui/MarkdownText';
import { buildCoachContext, summarizeClosedDays, buildBodyCompLine, CoachDay, CoachBodyComp } from '../domain/coachContext';
import Svg, { Path } from 'react-native-svg';

type Msg = { id: string; role: 'user' | 'ai'; text: string };

interface Props { onOpenConfig: () => void; onOpenPaywall?: () => void; }

export function CoachScreen({ onOpenConfig, onOpenPaywall }: Props) {
  const { profile, saveProfile } = useAppStorage();
  const { metrics, cycleDateKey, loading: metricsLoading, lastUpdated } = useWearableMetrics();
  const { source, brand } = useHealthKitShared();
  const { foods } = useFoodLogProvider();
  // Android: KeyboardAvoidingView + keyboardVerticalOffset does NOT lift a bottom-anchored
  // input when behavior='height' (verified: the offset had no effect). The reliable pattern
  // — same as RegistrarSheet/Config — is to read the REAL keyboard height and pad the input
  // row by it. iOS keeps behavior='padding' (works), so kbHeight is applied on Android only.
  const kbHeight = useKeyboardHeight();
  const { sub, canUseCoach, hasTrial, checkout } = useSubscription();
  const { user } = useAuth();
  const { getSummaries } = useSummaryService();

  // History (closed-day aggregates) + body composition for the Coach context. Loaded once
  // per mount; refreshed is not critical (the live "today" snapshot below always reflects
  // current foods/metrics). Aggregates use ONLY closed days (see coachContext).
  const [historyCtx, setHistoryCtx] = useState<{ last7: ReturnType<typeof summarizeClosedDays>; last30: ReturnType<typeof summarizeClosedDays> } | null>(null);
  const [bodyCompCtx, setBodyCompCtx] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        // Date range: last 30 calendar days (local).
        const todayD = new Date();
        const off = todayD.getTimezoneOffset();
        const toKey = new Date(todayD.getTime() - off * 60000).toISOString().split('T')[0];
        const fromKey = new Date(todayD.getTime() - off * 60000 - 30 * 86400000).toISOString().split('T')[0];
        const summaries = await getSummaries(fromKey, toKey);
        if (!cancelled && summaries) {
          const days: CoachDay[] = summaries.map(s => ({
            isClosed: s.isClosed,
            kcalIngested: s.kcalIngested,
            kcalBurned: s.kcalBurned,
            protIngested: s.protIngested,
            carbIngested: s.carbIngested,
            protGoal: s.protGoal,
          }));
          setHistoryCtx({
            last7: summarizeClosedDays(days, 7),
            last30: summarizeClosedDays(days, 30),
          });
        }
        // Body composition: two most recent measurements for latest + trend.
        const { data: comp } = await supabase
          .from('body_composition')
          .select('date, weight, fat_pct, muscle_kg, skeletal_kg, water_pct, protein_kg')
          .eq('user_id', user.id)
          .order('date', { ascending: false })
          .limit(2);
        if (!cancelled && comp && comp.length > 0) {
          const toBC = (r: any): CoachBodyComp => ({
            date: r.date, weight: r.weight, fatPct: r.fat_pct, muscleKg: r.muscle_kg,
            skeletalKg: r.skeletal_kg, waterPct: r.water_pct, proteinKg: r.protein_kg,
          });
          setBodyCompCtx(buildBodyCompLine(toBC(comp[0]), comp[1] ? toBC(comp[1]) : undefined));
        }
      } catch { /* non-critical: Coach still works with today's snapshot */ }
    })();
    return () => { cancelled = true; };
  }, [user, getSummaries]);

  const weight = parseFloat(profile?.weight ?? '75');
  const goal = profile?.goal ?? 'deficit';
  const totalIng = foods.reduce((s, f) => s + f.kcal, 0);
  const totalProt = foods.reduce((s, f) => s + f.prot, 0);
  const protGoal = profile?.protGoal ? parseInt(profile.protGoal) : null;
  const balance = totalIng - (metrics.kcalBurned ?? 0);
  const goalLabel = { deficit: 'Déficit', manten: 'Mantención', super: 'Superávit' }[goal];

  const now = new Date();
  const hora = `${now.getHours()}:${String(now.getMinutes()).padStart(2, '0')}`;
  const comidas = foods.length;

  // Build context: only include metrics that the source actually provides.
  // Whoop provides recovery, sleep quality, and strain. Apple/HC do not.
  const isWhoop = source === 'whoop';
  const sourceName = isWhoop ? 'Whoop' : brand || (source === 'apple' ? 'Apple Salud' : source === 'health_connect' ? 'Health Connect' : 'Sin wearable');

  const contextParts: string[] = [
    `Hora actual: ${hora}`,
    `Wearable: ${sourceName}`,
    `Comidas registradas hoy: ${comidas}`,
  ];

  // Whoop-only metrics: only include when source is Whoop AND data exists
  if (isWhoop) {
    if (metrics.recovery != null) contextParts.push(`Recovery ${metrics.recovery}%`);
    if (metrics.sleep != null) contextParts.push(`Sueño ${metrics.sleep}%`);
    if (metrics.strain != null) contextParts.push(`Strain ${metrics.strain}`);
  }

  // Caloric data: only include gasto/balance when we have evidence of a real reading.
  // lastUpdated !== null means the wearable delivered data this session (from API or DB).
  // kcalBurned > 0 is NOT redundant: covers the cache case where a previous session
  // wrote data to AsyncStorage but the current session hasn't re-synced yet
  // (lastUpdated is still null because setLastUpdated only fires after a DB/API read).
  // Without either condition, "Gasto 0 kcal" would present absence-as-zero — omit it.
  const hasWearableData = lastUpdated !== null || (metrics.kcalBurned ?? 0) > 0;

  const isTargetMode = profile?.trackingMode === 'target';
  const caloricTarget = profile?.caloricTarget ? parseInt(profile.caloricTarget) : null;
  if (isTargetMode && caloricTarget) {
    // Modo objetivo (sin wearable): no hay gasto. El eje es el OBJETIVO de calorías.
    const restantes = Math.max(0, caloricTarget - totalIng);
    contextParts.push(`Modo objetivo (sin wearable)`);
    contextParts.push(`Objetivo ${caloricTarget} kcal · ingeridas ${totalIng} kcal · te quedan ${restantes} kcal`);
  } else if (source && hasWearableData) {
    contextParts.push(`Gasto ${metrics.kcalBurned} kcal`);
    contextParts.push(`Ingeridas ${totalIng} kcal (balance ${balance >= 0 ? '+' : ''}${balance} kcal)`);
  } else if (source && !hasWearableData) {
    contextParts.push(`Ingeridas ${totalIng} kcal`);
    contextParts.push(`Wearable conectado pero sin datos de gasto aún — no calcular balance`);
  } else {
    contextParts.push(`Ingeridas ${totalIng} kcal`);
    contextParts.push(`Sin wearable conectado — no hay dato de gasto calórico`);
  }

  if (protGoal) {
    contextParts.push(`Proteína ${totalProt}g/${protGoal}g`);
  } else {
    contextParts.push(`Proteína ingerida hoy: ${totalProt}g (sin objetivo definido)`);
  }
  contextParts.push(`Objetivo: ${goalLabel}`);
  contextParts.push(`Peso: ${weight}kg`);

  // Carbs of today (was previously omitted entirely).
  const totalCarb = foods.reduce((s, f) => s + f.carb, 0);
  const carbGoal = profile?.carbGoal ? parseInt(profile.carbGoal) : null;
  if (carbGoal) contextParts.push(`Carbohidratos ${totalCarb}g/${carbGoal}g`);
  else if (totalCarb > 0) contextParts.push(`Carbohidratos ingeridos hoy: ${totalCarb}g (sin objetivo definido)`);

  // Objective ranges (numeric), so the Coach knows the target band, not just the label.
  if (profile?.balanceMin && profile?.balanceMax) contextParts.push(`Rango calórico objetivo: ${profile.balanceMin}–${profile.balanceMax}% del gasto`);

  const liveContext = buildCoachContext({
    todayParts: contextParts,
    bodyComp: bodyCompCtx,
    last7: historyCtx?.last7,
    last30: historyCtx?.last30,
  });

  const welcomeText = 'Soy tu coach. Te respondo con tus datos del día y tu historial — sin suposiciones.';

  const [messages, setMessages] = useState<Msg[]>([{ id: '1', role: 'ai', text: welcomeText }]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  // ─── Coach consent (Apple 5.1.2(i)) ─────────────────────────────────────────
  // Explicit permission before sending the day's data to Anthropic (Claude). Source of
  // truth is profile.coachConsentAt (DB column, auditable, cross-device). DB-FIRST: the
  // Coach only unlocks after the write confirms, so a failed write never leaves the user
  // chatting without a recorded consent, and once stored it never re-appears.
  const hasConsent = !!profile?.coachConsentAt;
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentError, setConsentError] = useState(false);

  const acceptConsent = async () => {
    if (consentSaving || !profile) return;
    setConsentSaving(true);
    setConsentError(false);
    const now = new Date().toISOString();
    try {
      // DB-first: write the column directly and verify the error. Only on success do we
      // propagate to the in-memory profile (saveProfile merges + caches). If the write
      // fails, we do NOT unlock — show an error and let the user retry.
      if (!user) throw new Error('no user');
      const { error } = await supabase.from('profiles').update({ coach_consent_at: now }).eq('id', user.id);
      if (error) throw error;
      await saveProfile({ ...profile, coachConsentAt: now });
    } catch (e) {
      captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'coach_consent' } });
      setConsentError(true);
    }
    setConsentSaving(false);
  };

  const sendMessage = async (text?: string) => {
    // HARD GATE: no consent → no send, regardless of entry point (chip, enter key, button).
    // This is the real barrier; the visual block below just reflects it.
    if (!hasConsent) return;
    const msg = (text || input).trim();
    if (!msg) return;
    const userMsg: Msg = { id: Date.now().toString(), role: 'user', text: msg };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput('');
    setLoading(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    try {
      const res = await authFetch('/functions/v1/ai-coach', { body: { messages: history.map(m => ({ role: m.role, text: m.text })), context: liveContext, llm: 'anthropic' }, allowAnonymous: true });
      if (!res) { setMessages(prev => [...prev, { id: (Date.now() + 1).toString(), role: 'ai', text: 'Error de conexión.' }]); setLoading(false); return; }
      const data = await res.json();
      // Surface the server's message when the call didn't produce a reply. On quota/limit
      // (503) or rate-limit/daily (429) the server sends a clear `error`; show THAT instead
      // of the generic "no pude responder", so the user gets an honest reason.
      const reply = data.text || data.error || 'No pude responder. Intenta de nuevo.';
      setMessages(prev => [...prev, { id: (Date.now() + 1).toString(), role: 'ai', text: reply }]);
    } catch (e) {
      // Report only real errors (malformed response / unexpected throw). A no-signal
      // failure is the user's environment, not a bug, and would flood Sentry on retries.
      if (!isNetworkError(e)) captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'ai_coach' } });
      setMessages(prev => [...prev, { id: (Date.now() + 1).toString(), role: 'ai', text: 'Error de conexión.' }]);
    }
    setLoading(false);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
  };

  // Gate: if user can't use coach (trial expired + no coach plan), show message
  if (!canUseCoach && !hasTrial) {
    return (
      <View style={st.container}>
        <View style={st.header}>
          <Text style={st.headerTitle}>Coach</Text>
          <Touchable style={st.cfgBtn} onPress={onOpenConfig}><View style={st.cfgIcon} /></Touchable>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: colors.textPrimary, textAlign: 'center', marginBottom: 12 }}>Coach IA no disponible</Text>
          <Text style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 21, marginBottom: 24 }}>Tu plan actual no incluye el Coach IA. Actualiza a Pro + Coach para acceder.</Text>
          {Platform.OS === 'web' ? (
            <Touchable style={{ height: 48, backgroundColor: '#E2231A', borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 }} onPress={() => checkout('coach')}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#fff' }}>Activar Pro + Coach</Text>
            </Touchable>
          ) : Platform.OS === 'android' ? (
            <Touchable style={{ height: 48, backgroundColor: '#E2231A', borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 }} onPress={() => { const { Linking: L } = require('react-native'); L.openURL('https://crescen.app/app'); }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#fff' }}>Activar en crescen.app</Text>
            </Touchable>
          ) : (
            <Touchable style={{ height: 48, backgroundColor: '#E2231A', borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 }} onPress={() => onOpenPaywall?.()}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#fff' }}>Activar Pro + Coach</Text>
            </Touchable>
          )}
        </View>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={st.container}
      /* iOS: behavior='padding' + offset 100 works, left untouched.
         Android: behavior=undefined — the KAV is inert here on purpose. Its offset had no
         effect (verified), so instead we lift the input with a real-height paddingBottom on
         the input row (below). No guessed number: it's the measured keyboard height. */
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
    >
      {/* Header */}
      <View style={st.header}>
        <Text style={st.headerTitle}>Coach</Text>
        <Touchable style={st.cfgBtn} onPress={onOpenConfig}><View style={st.cfgIcon} /></Touchable>
      </View>

      {/* Trial banner */}
      {hasTrial && (
        <View style={st.trial}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.textPrimary }}>Trial · Pro + Coach</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted }}>{sub.daysLeft} días restantes</Text>
          </View>
          <View style={st.trialTrack}><View style={[st.trialFill, { width: `${Math.round(((7 - sub.daysLeft) / 7) * 100)}%` }]} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 11 }}>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>Acceso completo durante el trial</Text>
            <Touchable onPress={() => { if (Platform.OS === 'ios' && onOpenPaywall) { onOpenPaywall(); } else { checkout('coach'); } }}><Text style={{ fontSize: 13, fontWeight: '700', color: colors.brand }}>Gestionar plan →</Text></Touchable>
          </View>
        </View>
      )}

      {/* Clear */}
      <Touchable style={st.clearRow} onPress={() => setMessages([{ id: '1', role: 'ai', text: welcomeText }])}>
        <Svg width={14} height={14} viewBox="0 0 24 24"><Path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" fill="none" stroke={colors.textFaint} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        <Text style={{ fontSize: 13, color: colors.textFaint }}>Limpiar</Text>
      </Touchable>

      {/* Messages */}
      <ScrollView ref={scrollRef} style={{ flex: 1, paddingHorizontal: 16 }} showsVerticalScrollIndicator={false} onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
        {messages.map(m => (
          <View key={m.id} style={[st.bubble, m.role === 'user' ? st.bubbleUser : st.bubbleAi]}>
            {m.role === 'user'
              ? <Text style={[st.bubbleText, { color: colors.white }]}>{m.text}</Text>
              : <MarkdownText text={m.text} style={st.bubbleText} />}
          </View>
        ))}
        {loading && <View style={st.bubbleAi}><ActivityIndicator size="small" color={colors.textMuted} /></View>}

        {/* Quick suggestions — hidden until consent (they also call sendMessage) */}
        {hasConsent && messages.length <= 2 && !loading && (
          <View style={st.chips}>
            {['¿Debería entrenar hoy?', '¿Cómo viene mi proteína?'].map(q => (
              <Touchable key={q} style={st.chip} onPress={() => sendMessage(q)}>
                <Text style={st.chipText}>{q}</Text>
              </Touchable>
            ))}
          </View>
        )}
        <View style={{ height: 10 }} />
      </ScrollView>

      {/* ─── Consent gate (Apple 5.1.2(i)) — blocks the input until accepted ─── */}
      {!hasConsent ? (
        <View style={[st.consent, Platform.OS === 'android' && kbHeight > 0 && { paddingBottom: kbHeight + 16 }]}>
          <Text style={st.consentTitle}>Tu Coach usa IA de Anthropic</Text>
          <Text style={st.consentBody}>
            Para responderte con tu contexto real, enviamos a Anthropic (Claude) los datos de tu día —calorías, proteína, carbohidratos, peso y, si usas Whoop, recovery, sueño y strain—, tus promedios recientes y tu composición corporal si la registraste. Anthropic no usa estos datos para entrenar sus modelos.
          </Text>
          {consentError && (
            <Text style={st.consentErr}>No se pudo guardar. Intenta de nuevo.</Text>
          )}
          <Touchable style={[st.consentBtn, consentSaving && { opacity: 0.6 }]} onPress={acceptConsent} disabled={consentSaving}>
            {consentSaving
              ? <ActivityIndicator size="small" color="#fff" />
              : <Text style={st.consentBtnText}>Entendido, usar el Coach</Text>}
          </Touchable>
          <Touchable style={st.consentLink} onPress={() => { const { Linking: L } = require('react-native'); L.openURL('https://crescen.app/privacidad'); }}>
            <Text style={st.consentLinkText}>Ver política de privacidad</Text>
          </Touchable>
        </View>
      ) : (
        /* Input — Android lifts the row by the real keyboard height (KAV is inert there) */
        <View style={[st.inputRow, Platform.OS === 'android' && kbHeight > 0 && { paddingBottom: kbHeight + 12 }]}>
          <TextInput style={st.input} value={input} onChangeText={setInput} placeholder="Escribe tu pregunta..." placeholderTextColor={colors.textFaint} returnKeyType="send" onSubmitEditing={() => sendMessage()} />
          <Touchable style={[st.sendBtn, !input.trim() && { opacity: 0.4 }]} onPress={() => sendMessage()} disabled={!input.trim()}>
            <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="#fff" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          </Touchable>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  consent: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.bgCard, padding: 18, gap: 10 },
  consentTitle: { fontSize: 15, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' },
  consentBody: { fontSize: 13, color: colors.textSecondary, lineHeight: 20, fontFamily: 'Inter' },
  consentErr: { fontSize: 12, color: colors.brand, fontFamily: 'Inter' },
  consentBtn: { height: 48, backgroundColor: colors.brand, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  consentBtnText: { fontSize: 15, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
  consentLink: { alignItems: 'center', paddingVertical: 6 },
  consentLinkText: { fontSize: 13, color: colors.textMuted, textDecorationLine: 'underline', fontFamily: 'Inter' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 18, paddingHorizontal: 20, paddingBottom: 14 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4 },
  cfgBtn: { width: 36, height: 36, borderRadius: 11, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  cfgIcon: { width: 15, height: 15, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted },

  trial: { marginHorizontal: 16, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 14, paddingHorizontal: 16, marginBottom: 14 },
  trialTrack: { height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  trialFill: { height: '100%', backgroundColor: colors.textMuted, borderRadius: 3 },

  clearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 6, paddingHorizontal: 16, marginBottom: 14 },

  bubble: { maxWidth: '82%', borderRadius: 18, padding: 15, paddingHorizontal: 17, marginBottom: 14 },
  bubbleAi: { alignSelf: 'flex-start', backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderBottomLeftRadius: 6 },
  bubbleUser: { alignSelf: 'flex-end', backgroundColor: colors.brand, borderBottomRightRadius: 6 },
  bubbleText: { fontSize: 15, color: colors.textPrimary, lineHeight: 22 },

  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4 },
  chip: { paddingVertical: 11, paddingHorizontal: 15, backgroundColor: 'rgba(226,35,26,0.06)', borderWidth: 1, borderColor: 'rgba(226,35,26,0.5)', borderRadius: 13 },
  chipText: { fontSize: 14, fontWeight: '500', color: colors.textPrimary },

  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14, paddingBottom: 18 },
  input: { flex: 1, height: 50, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 15, paddingHorizontal: 16, fontSize: 15, color: colors.textPrimary },
  sendBtn: { width: 50, height: 50, borderRadius: 15, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
});
