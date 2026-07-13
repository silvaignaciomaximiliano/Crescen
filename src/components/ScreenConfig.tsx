import React, { useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  Modal, TextInput, Platform, Alert,
} from 'react-native';
import { Colors, Fonts } from '../../constants/colors';
import { useAppStorage } from '../hooks/useAppStorage';
import { useAuth } from '../hooks/useAuth';
import { useApiKeys, LLMProvider } from '../hooks/useApiKeys';
import { useSubscription } from '../hooks/useSubscription';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';

type Goal = 'deficit' | 'manten' | 'super';
type Plan = 'pro' | 'coach';
type ConfirmAction = 'reconectar' | 'cerrar' | 'cancelar';

const GOAL_LABELS: Record<Goal, string> = {
  deficit: '↓ Déficit',
  manten:  '→ Mantener',
  super:   '↑ Superávit',
};

const PLAN_LABELS: Record<Plan, string> = {
  pro:   'Pro',
  coach: 'Pro + Coach',
};

interface Props {
  onBack: () => void;
  onReconectarWhoop: () => void;
}

export default function ScreenConfig({ onBack, onReconectarWhoop }: Props) {
  const { profile, saveProfile: persistProfile } = useAppStorage();
  const { signOut, user } = useAuth();
  const { sub, payments, checkout } = useSubscription();
  const { status: whoopStatus } = useWhoopAuth();
  const [savedOk, setSavedOk] = React.useState(false);

  // Sync local state when profile changes in context
  React.useEffect(() => {
    if (profile) {
      setWeight(profile.weight);
      setHeight(profile.height);
      setAge(profile.age);
      setGoal(profile.goal as Goal);
      setProtKg(profile.protKg);
      const defaults = profile.goal === 'super' ? ['110', '130'] : profile.goal === 'manten' ? ['90', '110'] : ['70', '90'];
      setBalanceMin(profile.balanceMin ?? defaults[0]);
      setBalanceMax(profile.balanceMax ?? defaults[1]);
    }
  }, [profile]);

  // Profile
  const displayName = profile?.name || user?.user_metadata?.name || user?.email?.split('@')[0] || '';
  const displayEmail = user?.email || '';
  const [editingName, setEditingName] = useState(false);
  const [tempName, setTempName] = useState('');

  // Body — inicializar desde perfil guardado
  const [weight, setWeight] = useState(profile?.weight  ?? '75');
  const [height, setHeight] = useState(profile?.height  ?? '178');
  const [age,    setAge]    = useState(profile?.age     ?? '32');
  const [goal,   setGoal]   = useState<Goal>((profile?.goal as Goal) ?? 'deficit');
  const [protKg, setProtKg] = useState(profile?.protKg  ?? '2.0');
  const [balanceMin, setBalanceMin] = useState(profile?.balanceMin ?? (profile?.goal === 'super' ? '110' : profile?.goal === 'manten' ? '90' : '70'));
  const [balanceMax, setBalanceMax] = useState(profile?.balanceMax ?? (profile?.goal === 'super' ? '130' : profile?.goal === 'manten' ? '110' : '90'));

  // Plan
  const [plan, setPlan] = useState<Plan>('coach');

  // Modals
  const [planModal,     setPlanModal]     = useState(false);
  const [confirmModal,  setConfirmModal]  = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>('cerrar');
  const [planDetailsVisible, setPlanDetailsVisible] = useState(false);

  // Plan selection
  const [selectedPlan, setSelectedPlan] = useState<Plan>('coach');

  // Feedback
  const [feedbackModal,   setFeedbackModal]   = useState(false);
  const [feedbackMsg,     setFeedbackMsg]     = useState('');
  const [feedbackCat,     setFeedbackCat]     = useState<'bug' | 'feedback' | 'reconexion'>('feedback');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSent,    setFeedbackSent]    = useState(false);

  // Security modals
  const [passModal,     setPassModal]     = useState(false);
  const [newPass,       setNewPass]       = useState('');
  const [newPassConf,   setNewPassConf]   = useState('');
  const [passError,     setPassError]     = useState<string | null>(null);
  const [passLoading,   setPassLoading]   = useState(false);
  const [passSuccess,   setPassSuccess]   = useState(false);

  const [emailModal,    setEmailModal]    = useState(false);
  const [newEmailVal,   setNewEmailVal]   = useState('');
  const [emailError,    setEmailError]    = useState<string | null>(null);
  const [emailLoading,  setEmailLoading]  = useState(false);
  const [emailSuccess,  setEmailSuccess]  = useState(false);

  // API Keys (BYO)
  const { keys: apiKeys, saveKeys: saveApiKeys, loading: keysLoading } = useApiKeys();
  const [editAnthropicKey, setEditAnthropicKey] = useState('');
  const [editOpenaiKey,    setEditOpenaiKey]    = useState('');
  const [editGeminiKey,    setEditGeminiKey]    = useState('');
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [keysSavedOk,   setKeysSavedOk]   = useState(false);

  // Sync API keys from loaded data
  React.useEffect(() => {
    if (!keysLoading) {
      setEditAnthropicKey(apiKeys.anthropic);
      setEditOpenaiKey(apiKeys.openai);
      setEditGeminiKey(apiKeys.gemini);
    }
  }, [apiKeys, keysLoading]);

  const handleSaveKeys = async () => {
    await saveApiKeys({
      anthropic: editAnthropicKey.trim(),
      openai:    editOpenaiKey.trim(),
      gemini:    editGeminiKey.trim(),
    });
    setKeysSavedOk(true);
    setTimeout(() => setKeysSavedOk(false), 2000);
  };

  const protGoal = Math.round(parseFloat(weight) * parseFloat(protKg));

  // — Helpers —
  const initials = displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

  // Guardar datos personales cuando cambian
  const saveBodyData = async () => {
    await persistProfile({ weight, height, age, goal, protKg, balanceMin, balanceMax });
    setSavedOk(true);
    setTimeout(() => setSavedOk(false), 2000);
  };

  const handleConfirm = (action: ConfirmAction) => {
    setConfirmAction(action);
    setConfirmModal(true);
  };

  const sendFeedback = async () => {
    if (!feedbackMsg.trim()) return;
    setFeedbackLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      await fetch(`${SUPABASE_URL}/functions/v1/send-feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session?.access_token ?? ''}`,
        },
        body: JSON.stringify({
          message: feedbackMsg.trim(),
          category: feedbackCat,
          context: {
            whoopStatus,
            platform: Platform.OS,
            timestamp: new Date().toISOString(),
            appVersion: '1.0.0',
          },
        }),
      });
      setFeedbackSent(true);
      setTimeout(() => { setFeedbackModal(false); setFeedbackSent(false); setFeedbackMsg(''); }, 2000);
    } catch (e) {
      console.error('Feedback error:', e);
    }
    setFeedbackLoading(false);
  };

  const executeAction = async () => {
    setConfirmModal(false);
    if (confirmAction === 'cerrar') {
      await signOut();
    } else if (confirmAction === 'reconectar') {
      onReconectarWhoop();
    } else if (confirmAction === 'cancelar') {
      // TODO: endpoint cancelación
    }
  };

  const confirmLabels: Record<ConfirmAction, { title: string; desc: string; btn: string }> = {
    reconectar: {
      title: 'Reconectar Whoop',
      desc:  'Se cerrará la conexión actual y deberás autorizar nuevamente con tus credenciales de Whoop.',
      btn:   'Reconectar',
    },
    cerrar: {
      title: 'Cerrar sesión',
      desc:  'Tus datos se conservan. Podrás volver a ingresar cuando quieras.',
      btn:   'Cerrar sesión',
    },
    cancelar: {
      title: 'Cancelar suscripción',
      desc:  'Tu suscripción se cancelará al final del período actual. Hasta entonces puedes seguir usando Crescen.',
      btn:   'Cancelar suscripción',
    },
  };

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        <TouchableOpacity onPress={onBack} style={s.backBtn}>
          <Text style={s.backText}>← Volver</Text>
        </TouchableOpacity>
        <Text style={s.headerTitle}>Configuración</Text>
        <View style={{ width: 60 }} />
      </View>

      <ScrollView style={s.scroll} contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>

        {/* — Perfil — */}
        <SectionTitle title="Perfil" />
        <View style={s.card}>
          <View style={s.profileRow}>
            <View style={s.avatar}>
              <Text style={s.avatarText}>{initials}</Text>
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.profileName}>{displayName || 'Sin nombre'}</Text>
            </View>
            <TouchableOpacity onPress={() => { setTempName(displayName); setEditingName(true); }}>
              <Text style={s.actionLink}>Editar</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* — Wearable — */}
        <SectionTitle title="Wearable" />
        <View style={s.card}>
          <View style={s.deviceRow}>
            <View style={[s.deviceDot, whoopStatus !== 'connected' && { backgroundColor: whoopStatus === 'error' ? Colors.error : Colors.t3 }]} />
            <Text style={s.rowLabel}>Whoop</Text>
            <Text style={[s.connectedText, whoopStatus !== 'connected' && { color: whoopStatus === 'error' ? Colors.error : Colors.t3 }]}>
              {whoopStatus === 'connected' ? 'Conectado' : whoopStatus === 'error' ? 'Desconectado' : 'Sin conexión'}
            </Text>
          </View>
        </View>

        {/* — Datos personales — */}
        <SectionTitle title="Datos personales" />
        <View style={s.card}>
          <InlineInput label="Peso" value={weight} onChange={(v) => { setWeight(v); }} unit="kg" keyboard="numeric" onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }} />
          <InlineInput label="Altura" value={height} onChange={(v) => { setHeight(v); }} unit="cm" keyboard="numeric" onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }} />
          <InlineInput label="Edad" value={age} onChange={(v) => { setAge(v); }} unit="años" keyboard="numeric" last onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }} />
        </View>

        {/* — Objetivo nutricional (calórico + proteína juntos) — */}
        <SectionTitle title="Objetivo nutricional" />
        <View style={s.segWrap}>
          {(['deficit', 'manten', 'super'] as Goal[]).map(g => (
            <TouchableOpacity
              key={g}
              style={[s.segOpt, goal === g && s.segOptActive]}
              onPress={() => {
                setGoal(g);
                const defaults = g === 'super' ? ['110', '130'] : g === 'manten' ? ['90', '110'] : ['70', '90'];
                setBalanceMin(defaults[0]);
                setBalanceMax(defaults[1]);
                persistProfile({ ...profile!, weight, height, age, goal: g, protKg, balanceMin: defaults[0], balanceMax: defaults[1] });
                setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
              }}
            >
              <Text style={[s.segText, goal === g && s.segTextActive]}>{GOAL_LABELS[g]}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {/* Rango balance + Proteína en misma card */}
        <View style={s.card}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderBottomWidth: 1, borderBottomColor: Colors.ibr }}>
            <Text style={{ fontSize: 15, color: Colors.t2 }}>Rango objetivo</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <TextInput
                style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 8, color: Colors.t1, fontSize: 14, padding: 8, width: 50, textAlign: 'center' }}
                value={balanceMin}
                onChangeText={setBalanceMin}
                onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }}
                keyboardType="numeric"
                keyboardAppearance="dark"
              />
              <Text style={{ color: Colors.t2, fontSize: 12 }}>—</Text>
              <TextInput
                style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 8, color: Colors.t1, fontSize: 14, padding: 8, width: 50, textAlign: 'center' }}
                value={balanceMax}
                onChangeText={setBalanceMax}
                onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }}
                keyboardType="numeric"
                keyboardAppearance="dark"
              />
              <Text style={{ color: Colors.t2, fontSize: 12 }}>%</Text>
            </View>
          </View>
          <InlineInput label="Proteína" value={protKg} onChange={(v) => { setProtKg(v); }} unit="g/kg" keyboard="numeric" last onBlur={() => { persistProfile({ ...profile!, weight, height, age, goal, protKg, balanceMin, balanceMax }); setSavedOk(true); setTimeout(() => setSavedOk(false), 2000); }} />
        </View>
        <Text style={s.protHint}>= {isNaN(protGoal) ? '—' : protGoal}g/día con {weight}kg</Text>

        {/* Auto-save toast */}
        {savedOk && (
          <View style={{ backgroundColor: Colors.eat + '15', borderWidth: 1, borderColor: Colors.eat + '40', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 12, marginHorizontal: 16, marginTop: 8 }}>
            <Text style={{ fontSize: 11, color: Colors.eat, textAlign: 'center' }}>✓ Guardado</Text>
          </View>
        )}

        {/* — Plan — */}
        <SectionTitle title="Plan" />
        <View style={s.card}>
          <View style={s.row}>
            <Text style={s.rowLabel}>Plan actual</Text>
            <Text style={[s.rowValue, { fontWeight: '600', color: Colors.t1 }]}>{sub.plan ? PLAN_LABELS[sub.plan as Plan] || sub.plan : 'Trial'}</Text>
          </View>
          <View style={[s.row, { borderBottomWidth: 0 }]}>
            <Text style={s.rowLabel}>Estado</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={s.rowValue}>
                {sub.status === 'active' ? `Activo · ${sub.daysLeft}d` :
                 sub.status === 'trial' ? `Trial · ${sub.daysLeft}d` :
                 'Expirado'}
              </Text>
              {sub.status === 'active' && <View style={s.okBadge}><Text style={s.okText}>✓</Text></View>}
            </View>
          </View>
        </View>

        {/* Detalles del plan (colapsable) */}
        <TouchableOpacity onPress={() => setPlanDetailsVisible(v => !v)} style={{ paddingHorizontal: 16, paddingVertical: 6 }}>
          <Text style={{ fontSize: 11, color: Colors.t3 }}>{planDetailsVisible ? '▲ Ocultar detalles' : '▼ Más información'}</Text>
        </TouchableOpacity>
        {planDetailsVisible && (
          <View style={[s.card, { marginTop: 4 }]}>
            <View style={s.row}>
              <Text style={s.rowLabel}>Inicio</Text>
              <Text style={s.rowValue}>{sub.startedAt ? new Date(sub.startedAt).toLocaleDateString('es-CL') : '—'}</Text>
            </View>
            <View style={s.row}>
              <Text style={s.rowLabel}>Próximo cobro</Text>
              <Text style={s.rowValue}>{sub.nextBillingAt ? new Date(sub.nextBillingAt).toLocaleDateString('es-CL') : '—'}</Text>
            </View>
            <View style={s.row}>
              <Text style={s.rowLabel}>Último pago</Text>
              <Text style={s.rowValue}>{sub.lastPaymentAt ? new Date(sub.lastPaymentAt).toLocaleDateString('es-CL') : '—'}</Text>
            </View>
            <View style={[s.row, { borderBottomWidth: 0 }]}>
              <Text style={s.rowLabel}>Método de pago</Text>
              <Text style={s.rowValue}>{sub.paymentMethod || '—'}</Text>
            </View>
          </View>
        )}

        {/* Historial de pagos */}
        {planDetailsVisible && payments.length > 0 && (
          <View style={[s.card, { marginTop: 8 }]}>
            <Text style={{ fontSize: 10, color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, padding: 14, paddingBottom: 6 }}>ÚLTIMOS PAGOS</Text>
            {payments.map((p, i) => (
              <View key={p.id} style={[s.row, i === payments.length - 1 && { borderBottomWidth: 0 }]}>
                <Text style={s.rowLabel}>{new Date(p.paidAt).toLocaleDateString('es-CL')}</Text>
                <Text style={s.rowValue}>
                  ${p.amount?.toLocaleString('es-CL')} {p.currency} {p.paymentMethod ? `· ${p.paymentMethod}` : ''}
                </Text>
              </View>
            ))}
          </View>
        )}

        <TouchableOpacity style={{ backgroundColor: Colors.eat, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginHorizontal: 16, marginTop: 12 }} onPress={() => { setSelectedPlan(plan); setPlanModal(true); }}>
          <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>Gestionar plan</Text>
        </TouchableOpacity>

        {/* — Zona de riesgo — */}
        <SectionTitle title="Zona de riesgo" />
        <View style={s.dangerCard}>
          <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: Colors.ibr }]}>
            <Text style={s.rowLabel}>Contraseña</Text>
            <TouchableOpacity onPress={() => { setNewPass(''); setNewPassConf(''); setPassError(null); setPassSuccess(false); setPassModal(true); }}>
              <Text style={s.actionLink}>Cambiar</Text>
            </TouchableOpacity>
          </View>
          <View style={[s.row, { borderBottomWidth: 1, borderBottomColor: Colors.ibr }]}>
            <Text style={s.rowLabel}>Email</Text>
            <TouchableOpacity onPress={() => { setNewEmailVal(''); setEmailError(null); setEmailSuccess(false); setEmailModal(true); }}>
              <Text style={s.actionLink}>Cambiar</Text>
            </TouchableOpacity>
          </View>
          <DangerRow label="Reconectar Whoop"      onPress={() => handleConfirm('reconectar')} />
          <DangerRow label="Cerrar sesión"          onPress={() => handleConfirm('cerrar')} />
          <DangerRow label="Cancelar suscripción"   onPress={() => handleConfirm('cancelar')} last />
        </View>

        {/* — Feedback — */}
        <SectionTitle title="Ayuda" />
        <View style={s.card}>
          <TouchableOpacity
            style={{ padding: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}
            onPress={() => { setFeedbackCat('feedback'); setFeedbackModal(true); }}
          >
            <Text style={{ fontSize: 16 }}>💬</Text>
            <Text style={{ fontSize: 14, color: Colors.t1 }}>Enviar feedback o reportar problema</Text>
          </TouchableOpacity>
        </View>

        <Text style={s.version}>Crescen v1.0.0 · Know your real energy balance.</Text>
        <View style={{ height: 40 }} />
      </ScrollView>

      {/* ===== MODAL EDITAR NOMBRE ===== */}
      <Modal visible={editingName} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title="Editar nombre" onClose={() => setEditingName(false)} />

            <View style={{ marginBottom: 14 }}>
              <Text style={{ fontSize: 10, color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 5 }}>NOMBRE</Text>
              <TextInput
                style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 15, padding: 13 }}
                value={tempName}
                onChangeText={setTempName}
                placeholder="Tu nombre"
                placeholderTextColor={Colors.t3}
                keyboardAppearance="dark"
                autoFocus
              />
            </View>

            <TouchableOpacity
              style={s.primaryBtn}
              onPress={async () => {
                if (tempName.trim().length < 2) return;
                const updatedProfile = { ...profile!, name: tempName.trim() };
                await persistProfile(updatedProfile);
                setEditingName(false);
              }}
            >
              <Text style={s.primaryBtnText}>Guardar</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setEditingName(false)}>
              <Text style={s.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ===== MODAL PLAN ===== */}
      <Modal visible={planModal} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title="Elige tu plan" onClose={() => setPlanModal(false)} />
            <Text style={s.planNote}>
              El pago se procesa en <Text style={{ color: Colors.metrics }}>crescen.app</Text> con MercadoPago.
            </Text>

            {(['pro', 'coach'] as Plan[]).map(p => (
              <TouchableOpacity
                key={p}
                style={[s.planOpt, selectedPlan === p && s.planOptActive]}
                onPress={() => setSelectedPlan(p)}
              >
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={s.planName}>{PLAN_LABELS[p]}</Text>
                    {p === 'coach' && <View style={s.popularBadge}><Text style={s.popularText}>Popular</Text></View>}
                  </View>
                  <Text style={s.planDesc}>
                    {p === 'pro'   ? 'App completa · sin coach IA' :
                     p === 'coach' ? 'App completa + Coach IA incluido' :
                                    'App completa + Coach IA con tu propia key'}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={s.planPrice}>Ver en web</Text>
                </View>
              </TouchableOpacity>
            ))}

            <TouchableOpacity style={s.primaryBtn} onPress={() => { checkout(selectedPlan); setPlanModal(false); }}>
              <Text style={s.primaryBtnText}>Gestionar en crescen.app →</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setPlanModal(false)}>
              <Text style={s.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ===== MODAL CONFIRMAR ACCIÓN ===== */}
      <Modal visible={confirmModal} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title={confirmLabels[confirmAction].title} onClose={() => setConfirmModal(false)} />
            <Text style={s.confirmDesc}>{confirmLabels[confirmAction].desc}</Text>

            <TouchableOpacity style={[s.primaryBtn, { backgroundColor: Colors.error }]} onPress={executeAction}>
              <Text style={s.primaryBtnText}>{confirmLabels[confirmAction].btn}</Text>
            </TouchableOpacity>

            {confirmAction === 'reconectar' && (
              <TouchableOpacity
                onPress={() => { setConfirmModal(false); setFeedbackCat('reconexion'); setFeedbackModal(true); }}
                style={{ marginTop: 12 }}
              >
                <Text style={{ fontSize: 13, color: Colors.metrics, textAlign: 'center' }}>
                  ¿Algo no funciona? Reportar problema
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity onPress={() => setConfirmModal(false)}>
              <Text style={s.cancelText}>Cancelar</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ===== MODAL CAMBIAR CONTRASEÑA ===== */}
      <Modal visible={passModal} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title="Cambiar contraseña" onClose={() => setPassModal(false)} />

            {passSuccess ? (
              <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                <Text style={{ fontSize: 36, marginBottom: 12 }}>✓</Text>
                <Text style={{ fontSize: 16, fontWeight: '600', color: Colors.t1 }}>Contraseña actualizada</Text>
                <TouchableOpacity onPress={() => setPassModal(false)} style={{ marginTop: 16 }}>
                  <Text style={{ fontSize: 14, color: Colors.brand }}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={{ marginBottom: 14 }}>
                  <Text style={{ fontSize: 10, color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 5 }}>NUEVA CONTRASEÑA</Text>
                  <TextInput
                    style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 15, padding: 13 }}
                    value={newPass}
                    onChangeText={setNewPass}
                    placeholder="Mínimo 6 caracteres"
                    placeholderTextColor={Colors.t3}
                    secureTextEntry
                    keyboardAppearance="dark"
                  />
                </View>

                <View style={{ marginBottom: 14 }}>
                  <Text style={{ fontSize: 10, color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 5 }}>CONFIRMAR CONTRASEÑA</Text>
                  <TextInput
                    style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 15, padding: 13 }}
                    value={newPassConf}
                    onChangeText={setNewPassConf}
                    placeholder="Repite la contraseña"
                    placeholderTextColor={Colors.t3}
                    secureTextEntry
                    keyboardAppearance="dark"
                  />
                </View>

                {passError && <Text style={{ fontSize: 13, color: Colors.error, marginBottom: 10, textAlign: 'center' }}>{passError}</Text>}

                <TouchableOpacity
                  style={[s.primaryBtn, passLoading && { opacity: 0.5 }]}
                  disabled={passLoading}
                  onPress={async () => {
                    setPassError(null);
                    if (!newPass.trim()) { setPassError('Ingresa una contraseña'); return; }
                    if (newPass.length < 6) { setPassError('Mínimo 6 caracteres'); return; }
                    if (newPass !== newPassConf) { setPassError('Las contraseñas no coinciden'); return; }
                    setPassLoading(true);
                    const { error } = await supabase.auth.updateUser({ password: newPass });
                    setPassLoading(false);
                    if (error) { setPassError(error.message); }
                    else { setPassSuccess(true); }
                  }}
                >
                  <Text style={s.primaryBtnText}>{passLoading ? 'Guardando...' : 'Guardar'}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* ===== MODAL CAMBIAR EMAIL ===== */}
      <Modal visible={emailModal} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title="Cambiar email" onClose={() => setEmailModal(false)} />

            {emailSuccess ? (
              <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                <Text style={{ fontSize: 36, marginBottom: 12 }}>✉️</Text>
                <Text style={{ fontSize: 16, fontWeight: '600', color: Colors.t1 }}>Revisa tu nuevo email</Text>
                <Text style={{ fontSize: 13, color: Colors.t2, textAlign: 'center', marginTop: 8 }}>
                  Te enviamos un link de confirmación a {newEmailVal}.
                </Text>
                <TouchableOpacity onPress={() => setEmailModal(false)} style={{ marginTop: 16 }}>
                  <Text style={{ fontSize: 14, color: Colors.brand }}>Cerrar</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                <View style={{ marginBottom: 14 }}>
                  <Text style={{ fontSize: 10, color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 5 }}>NUEVO EMAIL</Text>
                  <TextInput
                    style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 15, padding: 13 }}
                    value={newEmailVal}
                    onChangeText={setNewEmailVal}
                    placeholder="tu@nuevo-email.com"
                    placeholderTextColor={Colors.t3}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    keyboardAppearance="dark"
                  />
                </View>

                {emailError && <Text style={{ fontSize: 13, color: Colors.error, marginBottom: 10, textAlign: 'center' }}>{emailError}</Text>}

                <TouchableOpacity
                  style={[s.primaryBtn, emailLoading && { opacity: 0.5 }]}
                  disabled={emailLoading}
                  onPress={async () => {
                    setEmailError(null);
                    if (!newEmailVal.includes('@') || newEmailVal.length < 5) { setEmailError('Email inválido'); return; }
                    setEmailLoading(true);
                    const { error } = await supabase.auth.updateUser({ email: newEmailVal.trim() });
                    setEmailLoading(false);
                    if (error) { setEmailError(error.message); }
                    else { setEmailSuccess(true); }
                  }}
                >
                  <Text style={s.primaryBtnText}>{emailLoading ? 'Enviando...' : 'Cambiar email'}</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* ===== MODAL FEEDBACK ===== */}
      <Modal visible={feedbackModal} animationType="slide" transparent>
        <View style={s.overlay}>
          <View style={s.sheet}>
            <ModalHeader title="Enviar feedback" onClose={() => { setFeedbackModal(false); setFeedbackSent(false); }} />

            {feedbackSent ? (
              <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                <Text style={{ fontSize: 36, marginBottom: 12 }}>✓</Text>
                <Text style={{ fontSize: 16, fontWeight: '600', color: Colors.t1 }}>¡Enviado!</Text>
                <Text style={{ fontSize: 13, color: Colors.t2, marginTop: 6 }}>Gracias por tu feedback.</Text>
              </View>
            ) : (
              <>
                {/* Categoría */}
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
                  {([['bug', '🐛 Bug'], ['feedback', '💬 Sugerencia'], ['reconexion', '🔌 Conexión']] as const).map(([key, label]) => (
                    <TouchableOpacity
                      key={key}
                      style={{
                        flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center',
                        backgroundColor: feedbackCat === key ? Colors.brand + '20' : Colors.ib,
                        borderWidth: 1,
                        borderColor: feedbackCat === key ? Colors.brand : Colors.ibr,
                      }}
                      onPress={() => setFeedbackCat(key)}
                    >
                      <Text style={{ fontSize: 12, color: feedbackCat === key ? Colors.brand : Colors.t2 }}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                {/* Mensaje */}
                <TextInput
                  style={{
                    backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr,
                    borderRadius: 12, color: Colors.t1, fontSize: 14, padding: 14,
                    minHeight: 120, textAlignVertical: 'top',
                  }}
                  value={feedbackMsg}
                  onChangeText={setFeedbackMsg}
                  placeholder="Describe el problema o tu sugerencia..."
                  placeholderTextColor={Colors.t3}
                  multiline
                  maxLength={2000}
                  keyboardAppearance="dark"
                />

                <Text style={{ fontSize: 11, color: Colors.t3, marginTop: 6, textAlign: 'right' }}>
                  {feedbackMsg.length}/2000
                </Text>

                <TouchableOpacity
                  style={[s.primaryBtn, { marginTop: 12 }, (!feedbackMsg.trim() || feedbackLoading) && { opacity: 0.5 }]}
                  onPress={sendFeedback}
                  disabled={!feedbackMsg.trim() || feedbackLoading}
                >
                  <Text style={s.primaryBtnText}>{feedbackLoading ? 'Enviando...' : 'Enviar'}</Text>
                </TouchableOpacity>

                <Text style={{ fontSize: 11, color: Colors.t3, textAlign: 'center', marginTop: 10 }}>
                  Se incluirá info técnica (plataforma, estado Whoop) para resolver más rápido.
                </Text>
              </>
            )}
          </View>
        </View>
      </Modal>
    </View>
  );
}

// — Sub-components —
function SectionTitle({ title }: { title: string }) {
  return <Text style={st.title}>{title.toUpperCase()}</Text>;
}

function InlineInput({ label, value, onChange, unit, keyboard, last, onBlur }: {
  label: string; value: string; onChange: (v: string) => void;
  unit: string; keyboard?: any; last?: boolean; onBlur?: () => void;
}) {
  return (
    <View style={[ii.row, last && { borderBottomWidth: 0 }]}>
      <Text style={ii.label}>{label}</Text>
      <View style={ii.right}>
        <TextInput
          style={ii.input}
          value={value}
          onChangeText={onChange}
          onBlur={onBlur}
          keyboardType={keyboard || 'default'}
          keyboardAppearance="dark"
          textAlign="right"
        />
        <Text style={ii.unit}>{unit}</Text>
      </View>
    </View>
  );
}

function DangerRow({ label, onPress, last }: { label: string; onPress: () => void; last?: boolean }) {
  return (
    <TouchableOpacity style={[dr.row, last && { borderBottomWidth: 0 }]} onPress={onPress}>
      <Text style={dr.label}>{label}</Text>
      <Text style={dr.arrow}>›</Text>
    </TouchableOpacity>
  );
}

function ModalHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <View style={mh.row}>
      <Text style={mh.title}>{title}</Text>
      <TouchableOpacity onPress={onClose}><Text style={mh.close}>✕</Text></TouchableOpacity>
    </View>
  );
}

function ModalInput({ label, value, onChange, placeholder, keyboard, error, errorMsg }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; keyboard?: any; error?: boolean; errorMsg?: string;
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 11, color: Colors.t2, marginBottom: 5 }}>{label}</Text>
      <TextInput
        style={[mi2.input, error && mi2.inputErr]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={Colors.t3}
        keyboardType={keyboard || 'default'}
        keyboardAppearance="dark"
      />
      {error && errorMsg && <Text style={mi2.errMsg}>{errorMsg}</Text>}
    </View>
  );
}

// — Styles —
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0C10' },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: Colors.ibr,
    backgroundColor: Colors.cb,
  },
  backBtn: { width: 60 },
  backText: { fontSize: 14, color: Colors.brand },
  headerTitle: { fontSize: 17, fontWeight: '600', color: Colors.t1 },
  scroll: { flex: 1 },
  content: { paddingBottom: 40 },

  card: { backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 14, marginHorizontal: 16, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  rowLabel: { fontSize: 15, color: Colors.t2 },
  rowValue: { fontSize: 15, color: Colors.t1 },

  profileRow: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 20, fontWeight: '700', color: Colors.white },
  profileName: { fontSize: 16, fontWeight: '600', color: Colors.t1 },
  profileEmail: { fontSize: 13, color: Colors.t2, marginTop: 2 },
  actionLink: { fontSize: 13, color: Colors.brand },

  deviceRow: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  deviceDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.eat },
  connectedText: { fontSize: 12, color: Colors.eat, marginLeft: 'auto' },

  segWrap: { flexDirection: 'row', marginHorizontal: 16, backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, overflow: 'hidden' },
  segOpt: { flex: 1, padding: 12, alignItems: 'center' },
  segOptActive: { backgroundColor: Colors.brand },
  segText: { fontSize: 13, color: Colors.t2 },
  segTextActive: { color: Colors.white, fontWeight: '600' },

  protHint: { fontSize: 11, color: Colors.brand, marginHorizontal: 20, marginTop: 4, fontFamily: Fonts.mono },

  okBadge: { backgroundColor: Colors.eat + '1A', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  okText: { fontSize: 10, color: Colors.eat },

  saveDataBtn: { marginHorizontal: 16, marginTop: 8, alignItems: 'flex-end' },
  saveDataText: { fontSize: 13, color: Colors.brand },
  changePlanBtn: { marginHorizontal: 16, marginTop: 8 },
  changePlanText: { fontSize: 13, color: Colors.brand },

  apiKeyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  apiKeyInput: { flex: 1, backgroundColor: Colors.cb, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 10, color: Colors.t1, fontSize: 13, padding: 8, fontFamily: Fonts.mono },
  apiKeySection: { paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  apiKeyProvider: { fontSize: 11, color: Colors.t2, marginBottom: 6, fontFamily: Fonts.mono },

  dangerCard: { marginHorizontal: 16, backgroundColor: Colors.error + '0D', borderWidth: 1, borderColor: Colors.error + '26', borderRadius: 14, overflow: 'hidden' },
  version: { fontSize: 11, color: Colors.t3, textAlign: 'center', marginTop: 20 },

  // Modals
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: Colors.cb, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40 },

  avatarCenter: { alignItems: 'center', marginBottom: 20, gap: 8 },
  verifyEmoji: { fontSize: 36, textAlign: 'center', marginBottom: 10 },
  verifyText: { fontSize: 14, color: Colors.t2, textAlign: 'center', lineHeight: 22, marginBottom: 20 },
  codeRow: { flexDirection: 'row', gap: 8, justifyContent: 'center', marginBottom: 8 },
  codeInput: { width: 42, height: 52, backgroundColor: Colors.ib, borderWidth: 1.5, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  codeInputFilled: { borderColor: Colors.eat },
  codeErr: { fontSize: 11, color: Colors.error, textAlign: 'center', marginBottom: 12 },
  resendText: { fontSize: 13, color: Colors.t2, textAlign: 'center', marginTop: 12 },

  planNote: { fontSize: 13, color: Colors.t2, marginBottom: 12, lineHeight: 20 },
  planOpt: { backgroundColor: Colors.ib, borderWidth: 1.5, borderColor: Colors.ibr, borderRadius: 12, padding: 14, marginBottom: 8, flexDirection: 'row', alignItems: 'center' },
  planOptActive: { borderColor: Colors.brand, backgroundColor: Colors.brand + '0D' },
  planName: { fontSize: 15, fontWeight: '600', color: Colors.t1 },
  planDesc: { fontSize: 12, color: Colors.t2, marginTop: 3, lineHeight: 18 },
  planPrice: { fontSize: 16, fontWeight: '700', color: Colors.t1 },
  planPer: { fontSize: 11, color: Colors.t2 },
  popularBadge: { backgroundColor: Colors.brand + '26', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  popularText: { fontSize: 10, color: Colors.brand },

  confirmDesc: { fontSize: 14, color: Colors.t2, lineHeight: 22, marginBottom: 20 },

  primaryBtn: { backgroundColor: Colors.brand, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 8 },
  primaryBtnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
  cancelText: { color: Colors.t2, fontSize: 14, textAlign: 'center', paddingVertical: 12 },
});

const st = StyleSheet.create({
  title: { fontSize: 11, letterSpacing: 0.12, color: Colors.t2, fontFamily: Fonts.mono, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 6 },
});

const ii = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  label: { fontSize: 15, color: Colors.t2 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  input: { fontSize: 15, color: Colors.t1, minWidth: 60, textAlign: 'right' },
  unit: { fontSize: 13, color: Colors.t2 },
});

const dr = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 14, borderBottomWidth: 1, borderBottomColor: Colors.error + '1A' },
  label: { fontSize: 15, color: Colors.error },
  arrow: { fontSize: 20, color: Colors.error },
});

const mh = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  title: { fontSize: 17, fontWeight: '600', color: Colors.t1 },
  close: { fontSize: 20, color: Colors.t2 },
});

const mi2 = StyleSheet.create({
  input: { backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, color: Colors.t1, fontSize: 15, padding: 12 },
  inputErr: { borderColor: Colors.error },
  errMsg: { fontSize: 11, color: Colors.error, marginTop: 4 },
});
