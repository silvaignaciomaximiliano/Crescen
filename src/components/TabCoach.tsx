import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  TextInput, KeyboardAvoidingView, Platform, Modal,
} from 'react-native';
import { Colors } from '../../constants/colors';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useFoodLog, cycleToDateKey } from '../hooks/useFoodLog';
import { useAppStorage } from '../hooks/useAppStorage';
import { useApiKeys } from '../hooks/useApiKeys';
import { useSubscription } from '../hooks/useSubscription';
import { getLatestCycle, getLatestRecovery, getLatestSleep, buildWhoopMetrics } from '../data/whoopApi';
import { SUPABASE_ANON, supabase, SUPABASE_URL } from '../lib/supabaseClient';

const COACH_URL = `${SUPABASE_URL}/functions/v1/ai-coach`;

interface Message {
  id: string;
  role: 'user' | 'ai';
  text: string;
}

type LLM = 'anthropic' | 'openai' | 'gemini';

const LLM_LABELS: Record<LLM, string> = {
  anthropic: 'Claude',
  openai: 'GPT',
  gemini: 'Gemini',
};

export default function TabCoach() {
  const { getValidToken } = useWhoopAuth();
  const { profile } = useAppStorage();
  const { getKey } = useApiKeys();
  const { sub, canUseCoach, hasTrial, checkout } = useSubscription();

  const [whoop, setWhoop] = useState({ recovery: 0, sleep: 0, strain: 0, kcalBurned: 0 });
  const [cycleDateKey, setCycleDateKey] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    async function fetchWhoop() {
      try {
        const token = await getValidToken();
        if (!token || cancelled) return;
        const [cycle, recovery, sleep] = await Promise.all([
          getLatestCycle(token),
          getLatestRecovery(token),
          getLatestSleep(token),
        ]);
        if (!cancelled) {
          setWhoop(buildWhoopMetrics(cycle, recovery, sleep));
          if (cycle?.start) setCycleDateKey(cycleToDateKey(cycle.start));
        }
      } catch { /* mantener datos vacíos */ }
    }
    fetchWhoop();
    return () => { cancelled = true; };
  }, [profile]);

  const { foods } = useFoodLog(cycleDateKey);

  const goal       = profile?.goal ?? 'deficit';
  const weight     = parseFloat(profile?.weight ?? '75');
  const protKg     = parseFloat(profile?.protKg ?? '2');
  const totalIng   = foods.reduce((s, f) => s + f.kcal * f.servings, 0);
  const totalProt  = foods.reduce((s, f) => s + f.prot * f.servings, 0);
  const protGoal   = Math.round(weight * protKg);
  const balance    = totalIng - whoop.kcalBurned;
  const goalLabel  = { deficit: 'Déficit', manten: 'Mantención', super: 'Superávit' }[goal];

  const liveContext =
    `Recovery ${whoop.recovery}% · Sueño ${whoop.sleep}% · Strain ${whoop.strain} · ` +
    `Gasto ${whoop.kcalBurned} kcal · Ingeridas ${totalIng} kcal (balance ${balance >= 0 ? '+' : ''}${balance} kcal) · ` +
    `Proteína ${totalProt}g/${protGoal}g · Objetivo: ${goalLabel}`;

  // Mensaje de bienvenida personalizado con datos del día
  const welcomeText = whoop.recovery > 0
    ? `¡Hola! Tu recovery hoy es ${whoop.recovery}%${whoop.recovery >= 67 ? ' — buen día para entrenar.' : whoop.recovery >= 34 ? ' — modera la intensidad hoy.' : ' — prioriza descanso.'} ${totalIng > 0 ? `Llevas ${totalIng} kcal ingeridas.` : 'Aún no registras comidas.'} ¿En qué te ayudo?`
    : '¡Hola! Soy tu Coach IA. Pregúntame sobre tu recovery, sueño, balance calórico o proteína de hoy.';

  const [messages, setMessages]       = useState<Message[]>([
    { id: '1', role: 'ai', text: welcomeText },
  ]);
  const [input, setInput]             = useState('');
  const [activeLLM, setActiveLLM]     = useState<LLM>('anthropic');
  const [paywallVisible, setPaywall]  = useState(false);
  const [loading, setLoading]         = useState(false);
  const scrollRef = useRef<ScrollView>(null);

  const trialExhausted = !canUseCoach;
  const trialBarColor = sub.daysLeft <= 2 ? Colors.error : Colors.burn;

  const sendMessage = async () => {
    const text = input.trim();
    if (!text) return;
    if (trialExhausted) { setPaywall(true); return; }

    const userMsg: Message = { id: Date.now().toString(), role: 'user', text };
    const history = [...messages, userMsg];
    setMessages(history);
    setInput('');
    setLoading(true);
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);

    try {
      // Get user session token for authenticated edge function call
      const session = (await supabase.auth.getSession()).data.session;
      const authToken = session?.access_token || SUPABASE_ANON;

      const res = await fetch(COACH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          messages: history.map(m => ({ role: m.role, text: m.text })),
          context: liveContext,
          llm: activeLLM,
        }),
      });
      const data = await res.json();
      const ai: Message = {
        id: (Date.now() + 1).toString(),
        role: 'ai',
        text: data.text || 'No pude generar una respuesta. Intenta de nuevo.',
      };
      setMessages(prev => [...prev, ai]);
    } catch {
      setMessages(prev => [...prev, {
        id: (Date.now() + 1).toString(),
        role: 'ai',
        text: 'Error de conexión. Intenta de nuevo en un momento.',
      }]);
    } finally {
      setLoading(false);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
    }
  };

  const clearChat = () => setMessages([]);

  return (
    <KeyboardAvoidingView
      style={s.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={120}
    >
      {/* Trial bar */}
      {hasTrial && (
        <View style={s.trialBar}>
          <View style={s.trialHeader}>
            <Text style={[s.trialLabel, { color: trialBarColor }]}>Trial · Pro + Coach</Text>
            <Text style={s.trialCount}>{sub.daysLeft} días restantes</Text>
          </View>
          <View style={s.trialTrack}>
            <View style={[s.trialFill, { width: `${Math.round(((7 - sub.daysLeft) / 7) * 100)}%`, backgroundColor: trialBarColor }]} />
          </View>
          <View style={s.trialFooter}>
            <Text style={s.trialDays}>Acceso completo durante el trial</Text>
            <TouchableOpacity onPress={() => setPaywall(true)}>
              <Text style={s.trialCta}>Suscribirse →</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Clear */}
      <TouchableOpacity style={s.clearBtn} onPress={clearChat}>
        <Text style={s.clearText}>🗑 Limpiar</Text>
      </TouchableOpacity>

      {/* Messages */}
      <ScrollView
        ref={scrollRef}
        style={s.msgs}
        contentContainerStyle={s.msgsContent}
        showsVerticalScrollIndicator={false}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}
      >
        {messages.map(m => (
          <View key={m.id} style={[s.bubble, m.role === 'user' ? s.bubbleUser : s.bubbleAI]}>
            <Text style={[s.bubbleText, m.role === 'user' && { color: Colors.white }]}>{m.text}</Text>
          </View>
        ))}
        {loading && (
          <View style={s.bubbleAI}>
            <Text style={s.typingDots}>···</Text>
          </View>
        )}
        {/* Quick replies — solo si hay pocos mensajes */}
        {messages.length <= 2 && !loading && (
          <View style={s.quickReplies}>
            {[
              '¿Debería entrenar hoy?',
              '¿Qué comer post-entreno?',
              'Resumen de mi semana',
            ].map(q => (
              <TouchableOpacity
                key={q}
                style={s.quickReplyBtn}
                onPress={() => { setInput(q); }}
              >
                <Text style={s.quickReplyText}>{q}</Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
      </ScrollView>

      {/* LLM selector — solo visible si el usuario tiene keys propias (plan BYO) */}
      {(getKey('anthropic') || getKey('openai') || getKey('gemini')) ? (
        <View style={s.llmRow}>
          <Text style={s.llmLabel}>IA:</Text>
          {(Object.keys(LLM_LABELS) as LLM[]).map(llm => {
            const hasKey = !!getKey(llm);
            return (
              <TouchableOpacity
                key={llm}
                style={[s.llmPill, activeLLM === llm && s.llmPillActive, !hasKey && { opacity: 0.4 }]}
                onPress={() => hasKey && setActiveLLM(llm)}
                disabled={!hasKey}
              >
                <Text style={[s.llmPillText, activeLLM === llm && s.llmPillTextActive]}>
                  {LLM_LABELS[llm]}{activeLLM === llm ? ' ✓' : ''}{!hasKey ? ' 🔑' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : (
        <View style={s.llmRow}>
          <Text style={[s.llmLabel, { flex: 1 }]}>IA: Claude</Text>
        </View>
      )}

      {/* Input */}
      <View style={s.inputRow}>
        <TextInput
          style={s.input}
          value={input}
          onChangeText={setInput}
          placeholder="Escribe tu pregunta..."
          placeholderTextColor={Colors.t3}
          keyboardAppearance="dark"
          returnKeyType="send"
          onSubmitEditing={sendMessage}
          editable={!trialExhausted}
        />
        <TouchableOpacity
          style={[s.sendBtn, (!input.trim() || trialExhausted) && s.sendBtnDisabled]}
          onPress={sendMessage}
        >
          <Text style={s.sendIcon}>↑</Text>
        </TouchableOpacity>
      </View>

      {/* ===== PAYWALL MODAL ===== */}
      <Modal visible={paywallVisible} animationType="fade" transparent>
        <View style={s.paywallOverlay}>
          <View style={s.paywallCard}>
            <Text style={s.paywallEmoji}>⏰</Text>
            <Text style={s.paywallTitle}>Tu prueba gratuita terminó</Text>
            <Text style={s.paywallSub}>Elige tu plan para seguir usando Crescen.</Text>

            <TouchableOpacity style={s.planCard} onPress={() => { checkout('coach'); setPaywall(false); }}>
              <View style={{ flex: 1 }}>
                <Text style={s.planName}>Pro + Coach</Text>
                <Text style={s.planDesc}>Lo que usaste estos 7 días</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.planPrice}>$9.990</Text>
                <Text style={s.planPer}>/mes</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={[s.planCard, { marginBottom: 20 }]} onPress={() => { checkout('pro'); setPaywall(false); }}>
              <View style={{ flex: 1 }}>
                <Text style={s.planName}>Pro</Text>
                <Text style={s.planDesc}>Sin coach IA</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={s.planPrice}>$5.990</Text>
                <Text style={s.planPer}>/mes</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity style={s.primaryBtn} onPress={() => setPaywall(false)}>
              <Text style={s.primaryBtnText}>Suscribirse en crescen.app →</Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={() => setPaywall(false)}>
              <Text style={s.paywallCancel}>Cerrar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },

  ctxBar: {
    backgroundColor: Colors.brand + '14',
    borderWidth: 1,
    borderColor: Colors.brand + '26',
    borderRadius: 10,
    margin: 12,
    marginBottom: 6,
    padding: 10,
  },
  ctxText: { fontSize: 11, color: Colors.t2, lineHeight: 16 },

  trialBar: {
    backgroundColor: Colors.burn + '14',
    borderWidth: 1,
    borderColor: Colors.burn + '33',
    borderRadius: 8,
    marginHorizontal: 12,
    marginBottom: 4,
    padding: 8,
  },
  trialHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  trialLabel: { fontSize: 10, fontWeight: '600' },
  trialCount: { fontSize: 10, color: Colors.t2 },
  trialTrack: { height: 4, backgroundColor: Colors.cbr, borderRadius: 2, overflow: 'hidden', marginBottom: 4 },
  trialFill: { height: '100%', borderRadius: 2 },
  trialFooter: { flexDirection: 'row', justifyContent: 'space-between' },
  trialDays: { fontSize: 9, color: Colors.t3 },
  trialCta: { fontSize: 9, color: Colors.brand },

  clearBtn: { alignSelf: 'flex-end', paddingHorizontal: 14, paddingVertical: 4 },
  clearText: { fontSize: 11, color: Colors.t3 },

  msgs: { flex: 1 },
  msgsContent: { padding: 12, gap: 6, paddingBottom: 8 },

  bubble: {
    maxWidth: '85%',
    borderRadius: 14,
    padding: 10,
    marginBottom: 2,
  },
  bubbleAI: {
    backgroundColor: Colors.ib,
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderColor: Colors.ibr,
  },
  bubbleUser: {
    backgroundColor: Colors.brand,
    alignSelf: 'flex-end',
  },
  bubbleText: { fontSize: 13, color: Colors.t1, lineHeight: 19 },
  typingDots: { fontSize: 18, color: Colors.t2, letterSpacing: 2 },

  quickReplies: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  quickReplyBtn: {
    backgroundColor: Colors.brand + '14',
    borderWidth: 1,
    borderColor: Colors.brand + '33',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  quickReplyText: { fontSize: 12, color: Colors.brand, fontWeight: '500' },

  llmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: Colors.ibr,
  },
  llmLabel: { fontSize: 10, color: Colors.t2, marginRight: 2 },
  llmPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.ibr,
    backgroundColor: Colors.cb,
  },
  llmPillActive: {
    backgroundColor: Colors.brand + '26',
    borderColor: Colors.brand + '66',
  },
  llmPillText: { fontSize: 11, color: Colors.t2 },
  llmPillTextActive: { color: Colors.brand, fontWeight: '600' },

  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: Platform.OS === 'ios' ? 16 : 10,
    paddingTop: 8,
  },
  input: {
    flex: 1,
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 14,
    color: Colors.t1,
    fontSize: 13,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  sendBtn: {
    width: 38,
    height: 38,
    backgroundColor: Colors.brand,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: { backgroundColor: Colors.ibr },
  sendIcon: { fontSize: 18, color: Colors.white, fontWeight: '700' },

  // Paywall
  paywallOverlay: {
    flex: 1,
    backgroundColor: 'rgba(11,14,17,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  paywallCard: { width: '100%', alignItems: 'center' },
  paywallEmoji: { fontSize: 44, marginBottom: 12 },
  paywallTitle: { fontSize: 20, fontWeight: '700', color: Colors.t1, marginBottom: 6, textAlign: 'center' },
  paywallSub: { fontSize: 14, color: Colors.t2, lineHeight: 22, marginBottom: 20, textAlign: 'center' },
  planCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 14,
    padding: 16,
    width: '100%',
    marginBottom: 8,
  },
  planName: { fontSize: 15, fontWeight: '600', color: Colors.t1 },
  planDesc: { fontSize: 12, color: Colors.t2, marginTop: 2 },
  planPrice: { fontSize: 18, fontWeight: '700', color: Colors.t1 },
  planPer: { fontSize: 11, color: Colors.t2 },
  primaryBtn: {
    backgroundColor: Colors.brand,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    width: '100%',
    marginBottom: 12,
  },
  primaryBtnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
  paywallCancel: { fontSize: 14, color: Colors.t2, paddingVertical: 8 },
});
