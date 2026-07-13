import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, TextInput, StyleSheet, Modal, Platform, KeyboardAvoidingView, Linking, Alert } from 'react-native';
import { colors, radius, space } from '../theme';
import { Card } from '../ui/Card';
import { PrimaryButton } from '../ui/PrimaryButton';
import { SegmentedControl } from '../ui/SegmentedControl';
import { useAppStorage } from '../hooks/useAppStorage';
import { useAuth } from '../hooks/useAuth';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useSubscription } from '../hooks/useSubscription';
import { useNutriSubscription } from '../hooks/useNutriSubscription';
import { useIAP } from '../hooks/useIAP';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import Svg, { Path } from 'react-native-svg';

interface Props { onBack: () => void; onReconectarWhoop: () => void; onDisconnectWearable?: () => void; onOpenPrivacy?: () => void; onOpenTerms?: () => void; }
type Goal = 'deficit' | 'manten' | 'super';
const GOAL_LABELS: Record<Goal, string> = { deficit: '↓ Déficit', manten: '→ Mantener', super: '↑ Superávit' };

function NutriLinkSection() {
  const [code, setCode] = useState('');
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linked, setLinked] = useState(false);
  const [paused, setPaused] = useState(false);

  const handleLink = async () => {
    if (code.length !== 6) { setError('Código de 6 caracteres'); return; }
    setLinking(true);
    setError(null);
    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) { setError('Sesión expirada'); setLinking(false); return; }
      const res = await fetch(`${SUPABASE_URL}/functions/v1/nutri-invite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: 'redeem', code: code.toUpperCase() }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.error || 'Error al vincular'); }
      else { setLinked(true); setPaused(data.personal_paused === true); }
    } catch (e: any) { setError(e.message || 'Error de conexión'); }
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
        <Pressable
          style={{ backgroundColor: colors.brand, borderRadius: 13, paddingHorizontal: 18, justifyContent: 'center', opacity: linking ? 0.6 : 1 }}
          onPress={handleLink}
          disabled={linking}
        >
          <Text style={{ fontFamily: 'Inter', fontWeight: '700', fontSize: 14, color: '#fff' }}>Vincular</Text>
        </Pressable>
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
  }, [user]);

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

function NutriRangeSection() {
  const { user } = useAuth();
  const [rangeMin, setRangeMin] = useState('90');
  const [rangeMax, setRangeMax] = useState('110');
  const [nutriGoal, setNutriGoal] = useState<'deficit' | 'manten' | 'super'>('manten');
  const [saved, setSaved] = useState(false);
  const [editing, setEditing] = useState(false);

  React.useEffect(() => {
    if (!user) return;
    supabase.from('profiles').select('nutri_range_min, nutri_range_max, nutri_goal').eq('id', user.id).single().then(({ data }) => {
      if (data?.nutri_range_min) setRangeMin(String(data.nutri_range_min));
      if (data?.nutri_range_max) setRangeMax(String(data.nutri_range_max));
      if (data?.nutri_goal) setNutriGoal(data.nutri_goal);
    });
  }, [user]);

  const handleSave = async (goal?: string, min?: string, max?: string) => {
    if (!user) return;
    const update: Record<string, any> = { updated_at: new Date().toISOString() };
    update.nutri_range_min = parseInt(min || rangeMin) || 90;
    update.nutri_range_max = parseInt(max || rangeMax) || 110;
    update.nutri_goal = goal || nutriGoal;
    await supabase.from('profiles').update(update).eq('id', user.id);
    setEditing(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const goalIdx = nutriGoal === 'deficit' ? 0 : nutriGoal === 'manten' ? 1 : 2;
  const goalColor = nutriGoal === 'deficit' ? colors.ok : nutriGoal === 'super' ? colors.brand : colors.brandBlue;

  return (
    <View style={{ gap: 14 }}>
      <SegmentedControl
        segments={['↓ Déficit', '→ Mantener', '↑ Superávit']}
        active={goalIdx}
        onChange={(i) => {
          const g = (['deficit', 'manten', 'super'] as const)[i];
          setNutriGoal(g);
          const defs = g === 'super' ? ['110', '130'] : g === 'manten' ? ['90', '110'] : ['70', '90'];
          setRangeMin(defs[0]);
          setRangeMax(defs[1]);
          handleSave(g, defs[0], defs[1]);
        }}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontSize: 14, color: colors.textSecondary }}>Rango</Text>
        {editing ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <TextInput
              style={{ width: 46, height: 36, backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, textAlign: 'center', fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 14, color: goalColor }}
              value={rangeMin}
              onChangeText={setRangeMin}
              keyboardType="numeric"
              autoFocus
            />
            <Text style={{ color: colors.textFaint }}>–</Text>
            <TextInput
              style={{ width: 46, height: 36, backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, textAlign: 'center', fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 14, color: goalColor }}
              value={rangeMax}
              onChangeText={setRangeMax}
              onBlur={() => handleSave()}
              keyboardType="numeric"
            />
            <Text style={{ fontSize: 13, color: colors.textMuted }}>%</Text>
          </View>
        ) : (
          <Pressable onPress={() => setEditing(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 16, color: goalColor }}>
              {saved ? '✓' : `${rangeMin}–${rangeMax}%`}
            </Text>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

export function ConfigScreen({ onBack, onReconectarWhoop, onDisconnectWearable, onOpenPrivacy, onOpenTerms }: Props) {
  const { profile, saveProfile } = useAppStorage();
  const { signOut, user } = useAuth();
  const { status: whoopStatus } = useWhoopAuth();
  const { sub, checkout, isNutriPatient, wasNutriUnlinked, dismissNutriUnlinked } = useSubscription();
  const nutri = useNutriSubscription();
  const iap = useIAP(profile?.isNutri ? 'nutritionist' : 'user');
  const [savedOk, setSavedOk] = useState(false);

  const [weight, setWeight] = useState(profile?.weight ?? '75');
  const [height, setHeight] = useState(profile?.height ?? '178');
  const [age, setAge] = useState(profile?.age ?? '32');
  const [goal, setGoal] = useState<Goal>((profile?.goal as Goal) ?? 'deficit');
  const [protKg, setProtKg] = useState(profile?.protKg ?? '2.0');
  const [balanceMin, setBalanceMin] = useState(profile?.balanceMin ?? '70');
  const [balanceMax, setBalanceMax] = useState(profile?.balanceMax ?? '90');

  const [confirmAction, setConfirmAction] = useState<'cerrar' | 'reconectar' | 'cancelar' | null>(null);
  const [passModal, setPassModal] = useState(false);
  const [emailModal, setEmailModal] = useState(false);
  const [planModal, setPlanModal] = useState(false);
  const [newPass, setNewPass] = useState('');
  const [newPassRepeat, setNewPassRepeat] = useState('');
  const [currentPass, setCurrentPass] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailConfirmPass, setEmailConfirmPass] = useState('');
  const [feedbackModal, setFeedbackModal] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [feedbackType, setFeedbackType] = useState<'problema' | 'mejora' | 'conexion'>('problema');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [cancelModal, setCancelModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [nutriModal, setNutriModal] = useState(false);
  const [nutriCode, setNutriCode] = useState('');
  const [nutriLoading, setNutriLoading] = useState(false);
  const [nutriResult, setNutriResult] = useState<string | null>(null);

  const protGoal = Math.round(parseFloat(weight) * parseFloat(protKg));
  const displayName = profile?.name || user?.email?.split('@')[0] || '';
  const initials = displayName.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase() || '?';

  const autoSave = () => {
    saveProfile({ weight, height, age, goal, protKg, balanceMin, balanceMax });
    setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
  };

  const goalIdx = goal === 'deficit' ? 0 : goal === 'manten' ? 1 : 2;

  return (
    <View style={s.container}>
      {/* Header */}
      <View style={s.header}>
        {Platform.OS !== 'android' && <Pressable onPress={onBack} style={{ flex: 1 }}><Text style={s.back}>‹ Volver</Text></Pressable>}
        {Platform.OS === 'android' && <View style={{ flex: 1 }} />}
        <Text style={s.headerTitle}>Configuración</Text>
        <View style={{ flex: 1 }} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>

        {/* PERFIL — unified for nutri (name + specialties in one card) */}
        <Text style={s.secLabel}>PERFIL</Text>
        <Card style={[s.profileCard, profile?.isNutri && { flexDirection: 'column', alignItems: 'stretch', gap: 12 }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={s.profileAvatar}><Text style={s.avatarText}>{initials}</Text></View>
            <Text style={s.profileName}>{displayName}</Text>
          </View>
          {/* Nutri specialties inline */}
          {profile?.isNutri && <NutriProfileSection />}
        </Card>

        {/* RANGO OBJETIVO — nutri define el rango de adherencia para sus pacientes */}
        {profile?.isNutri && (
          <>
            <Text style={s.secLabel}>RANGO OBJETIVO</Text>
            <Card style={{ padding: 16 }}>
              <Text style={{ fontSize: 12, color: colors.textMuted, marginBottom: 12, lineHeight: 17 }}>
                Rango calórico que define "día cumplido" para tus pacientes. Si un paciente come dentro de este % respecto a su meta, cuenta como día ok.
              </Text>
              <NutriRangeSection />
            </Card>
          </>
        )}

        {/* WEARABLE — solo si tiene wearable */}
        {(!profile?.isNutri || profile?.wearableModel) && (
          <>
            <Text style={s.secLabel}>WEARABLE</Text>
            <Card style={{ padding: 14, gap: 10 }}>
              <View style={s.row}>
                <View style={[s.dot, (whoopStatus === 'connected' || whoopStatus === 'error') && { backgroundColor: whoopStatus === 'connected' ? colors.ok : colors.warn }]} />
                <Text style={{ flex: 1, fontSize: 16, color: colors.textPrimary }}>
                  {whoopStatus === 'connected' || whoopStatus === 'error' ? 'Whoop' : 'Sin conexión'}
                </Text>
                <Text style={{ fontSize: 14, fontWeight: '600', color: whoopStatus === 'connected' ? colors.ok : whoopStatus === 'error' ? colors.warn : colors.textFaint }}>
                  {whoopStatus === 'connected' ? 'Conectado' : whoopStatus === 'error' ? 'Reconectar' : 'Desconectado'}
                </Text>
              </View>
              <View style={{ borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)', paddingTop: 10, gap: 4 }}>
                <Pressable style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }} onPress={onReconectarWhoop}>
                  <Text style={{ fontSize: 15, color: colors.textPrimary }}>Sincronizar</Text>
                  <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
                </Pressable>
              </View>
            </Card>
          </>
        )}

        {/* DATOS PERSONALES — solo si tiene wearable (deportista activo) */}
        {(!profile?.isNutri || profile?.wearableModel) && (
          <>
            <Text style={s.secLabel}>DATOS PERSONALES</Text>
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
                <DataRow label="Peso" value={weight} unit="kg" onChange={setWeight} onBlur={autoSave} />
                <DataRow label="Altura" value={height} unit="cm" onChange={setHeight} onBlur={autoSave} border />
                <DataRow label="Edad" value={age} unit="años" onChange={setAge} onBlur={autoSave} last />
              </Card>
            )}

            {/* OBJETIVO NUTRICIONAL — oculto si está vinculado a un nutri (el nutri define los objetivos) */}
            {!isNutriPatient ? (
              <>
                <Text style={s.secLabel}>OBJETIVO NUTRICIONAL</Text>
                <SegmentedControl
                  segments={['↓ Déficit', '→ Mantener', '↑ Superávit']}
                  active={goalIdx}
                  onChange={(i) => {
                    const g = (['deficit', 'manten', 'super'] as Goal[])[i];
                    setGoal(g);
                    const defs = g === 'super' ? ['110','130'] : g === 'manten' ? ['90','110'] : ['70','90'];
                    setBalanceMin(defs[0]); setBalanceMax(defs[1]);
                    saveProfile({ weight, height, age, goal: g, protKg, balanceMin: defs[0], balanceMax: defs[1] });
                  }}
                />
                <Card style={{ padding: 2, paddingHorizontal: 16, marginTop: 12 }}>
                  <RangeRow balanceMin={balanceMin} balanceMax={balanceMax} setBalanceMin={setBalanceMin} setBalanceMax={setBalanceMax} onSave={autoSave} />
                  <ProtRow protKg={protKg} setProtKg={setProtKg} onSave={autoSave} protGoal={protGoal} weight={weight} />
                </Card>
              </>
            ) : (
              <>
                <Text style={s.secLabel}>OBJETIVO NUTRICIONAL</Text>
                <Card style={{ padding: 2, paddingHorizontal: 16 }}>
                  <View style={[s.dataRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.rowLabel}>Objetivo</Text>
                    <Text style={s.valDisplay}>{GOAL_LABELS[goal]}</Text>
                  </View>
                  <View style={s.dataRow}>
                    <Text style={s.rowLabel}>Proteína</Text>
                    <Text style={s.valDisplay}>{protKg} <Text style={s.unit}>g/kg</Text></Text>
                  </View>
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
              <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{sub.plan || 'Trial'}</Text>
            </View>
            <View style={[s.dataRow, { borderBottomWidth: 0 }]}>
              <Text style={s.rowLabel}>Estado</Text>
              <Text style={{ fontSize: 15, color: colors.textPrimary }}>{sub.status === 'trial' ? `Trial · ${sub.daysLeft}d` : sub.status === 'active' ? 'Activo' : 'Expirado'}</Text>
            </View>
          </Card>
        )}
        <Pressable style={s.accountRow} onPress={() => setPlanModal(true)}>
          <Text style={s.accountLabel}>Ver detalles del plan</Text>
          <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
        </Pressable>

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
                    <Pressable onPress={dismissNutriUnlinked} style={{ marginTop: 10 }}>
                      <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.textFaint }}>Entendido ✕</Text>
                    </Pressable>
                  </View>
                </View>
              </Card>
            )}

            <Card style={{ padding: 2, paddingHorizontal: 16 }}>
              <Pressable style={s.accountRow} onPress={() => setNutriModal(true)}>
                <Text style={s.accountLabel}>Vincular nutricionista</Text>
                <Text style={s.accountAction}>Código</Text>
              </Pressable>
            </Card>
            {isNutriPatient && (
              <Card style={{ marginTop: 14, padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok }} />
                    <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textPrimary }}>Vinculado con nutricionista</Text>
                  </View>
                  <Pressable onPress={() => {
                    Alert.alert(
                      'Desvincularme',
                      'Si te desvinculás, tu nutricionista ya no podrá ver tus datos. Tu plan personal se reactivará.',
                      [
                        { text: 'Cancelar', style: 'cancel' },
                        { text: 'Desvincularme', style: 'destructive', onPress: async () => {
                          try {
                            const session = (await supabase.auth.getSession()).data.session;
                            if (!session) return;
                            await fetch(`${SUPABASE_URL}/functions/v1/nutri-invite`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
                              body: JSON.stringify({ action: 'self_unlink' }),
                            });
                            setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
                          } catch {}
                        }},
                      ]
                    );
                  }}>
                    <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.brand }}>Desvincular</Text>
                  </Pressable>
                </View>
              </Card>
            )}
          </>
        )}

        {/* CUENTA */}
        <Text style={[s.secLabel, { marginTop: 24 }]}>CUENTA</Text>
        <Card style={{ padding: 2, paddingHorizontal: 16 }}>
          <Pressable style={s.accountRow} onPress={() => setPassModal(true)}>
            <Text style={s.accountLabel}>Contraseña</Text>
            <Text style={s.accountAction}>Cambiar</Text>
          </Pressable>
          <Pressable style={s.accountRow} onPress={() => setEmailModal(true)}>
            <Text style={s.accountLabel}>Email</Text>
            <Text style={s.accountAction}>Cambiar</Text>
          </Pressable>
          {Platform.OS === 'ios' && (
            <Pressable style={s.accountRow} onPress={async () => {
              await iap.restore();
              setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
            }}>
              <Text style={s.accountLabel}>Restaurar compras</Text>
              <Text style={s.accountAction}>iOS</Text>
            </Pressable>
          )}
        </Card>

        {/* DESTRUCTIVOS — mensajes adaptados al rol */}
        <Card style={{ padding: 2, paddingHorizontal: 16, marginTop: 14, borderColor: 'rgba(226,35,26,0.25)' }}>
          <Pressable style={s.dangerRow} onPress={() => setConfirmAction('cerrar')}>
            <Text style={s.dangerText}>Cerrar sesión</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Pressable>
          <Pressable style={s.dangerRow} onPress={() => setCancelModal(true)}>
            <Text style={s.dangerText}>{profile?.isNutri ? 'Cancelar plan nutricionista' : 'Cancelar suscripción'}</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Pressable>
          <Pressable style={[s.dangerRow, { borderBottomWidth: 0 }]} onPress={() => setDeleteModal(true)}>
            <Text style={s.dangerText}>Eliminar cuenta</Text>
            <Text style={{ fontSize: 16, color: colors.brand }}>›</Text>
          </Pressable>
        </Card>

        {/* AYUDA */}
        <Text style={[s.secLabel, { marginTop: 24 }]}>AYUDA</Text>
        <Pressable style={s.feedbackRow} onPress={() => setFeedbackModal(true)}>
          <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M21 12a8 8 0 0 1-11.5 7.2L4 20l1-4.5A8 8 0 1 1 21 12z" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          <Text style={{ fontSize: 15, color: colors.textPrimary }}>Enviar feedback o reportar problema</Text>
        </Pressable>

        {/* Legal */}
        <View style={s.legalSection}>
          <Text style={s.sectionTitle}>AYUDA Y LEGAL</Text>
          <View style={s.legalCard}>
            <Pressable style={[s.accountRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]} onPress={onOpenPrivacy}>
              <Text style={s.accountLabel}>Política de privacidad</Text>
              <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
            </Pressable>
            <Pressable style={s.accountRow} onPress={onOpenTerms}>
              <Text style={s.accountLabel}>Términos de uso</Text>
              <Text style={{ fontSize: 16, color: colors.textFaint }}>›</Text>
            </Pressable>
          </View>
        </View>

        <View style={{ height: 40 }} />
      </ScrollView>

      {/* Password modal */}
      <Modal visible={passModal} animationType="slide" transparent>
        <Pressable style={s.modalOverlay} onPress={() => setPassModal(false)}>
          <Pressable style={s.modalCard} onPress={() => {}}>
            <View style={s.modalGrabber} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cambiar contraseña</Text>
              <Pressable onPress={() => { setPassModal(false); setNewPass(''); setNewPassRepeat(''); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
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
          </Pressable>
        </Pressable>
      </Modal>

      {/* Email modal */}
      <Modal visible={emailModal} animationType="slide" transparent>
        <Pressable style={s.modalOverlay} onPress={() => setEmailModal(false)}>
          <Pressable style={s.modalCard} onPress={() => {}}>
            <View style={s.modalGrabber} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cambiar email</Text>
              <Pressable onPress={() => { setEmailModal(false); setNewEmail(''); setEmailConfirmPass(''); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <Text style={{ fontSize: 11, color: colors.textFaint }}>ACTUAL</Text>
              <View style={{ backgroundColor: colors.brandBlue + '22', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 }}>
                <Text style={{ fontSize: 12, color: colors.brandBlue }}>{user?.email}</Text>
              </View>
            </View>
            <Text style={s.modalLabel}>NUEVO EMAIL</Text>
            <TextInput style={s.modalInput} value={newEmail} onChangeText={setNewEmail} placeholder="tu@nuevo-email.com" placeholderTextColor={colors.textFaint} keyboardType="email-address" autoCapitalize="none" />
            <Text style={s.modalLabel}>CONTRASEÑA PARA CONFIRMAR</Text>
            <TextInput style={s.modalInput} value={emailConfirmPass} onChangeText={setEmailConfirmPass} placeholder="Tu contraseña actual" placeholderTextColor={colors.textFaint} secureTextEntry />
            <Text style={{ fontSize: 11, color: colors.textFaint, marginBottom: 16 }}>Te enviaremos un link de verificación al nuevo email.</Text>
            <PrimaryButton label="Guardar email" onPress={async () => {
              if (!newEmail.includes('@')) return;
              const { error } = await supabase.auth.updateUser({ email: newEmail });
              if (!error) {
                setEmailModal(false); setNewEmail(''); setEmailConfirmPass('');
                setSavedOk(true); setTimeout(() => setSavedOk(false), 2000);
              }
            }} />
          </Pressable>
        </Pressable>
      </Modal>

      {/* Feedback modal */}
      <Modal visible={feedbackModal} animationType="slide" transparent>
        <KeyboardAvoidingView style={s.modalOverlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Enviar feedback</Text>
              <Pressable onPress={() => { setFeedbackModal(false); setFeedbackMsg(''); setFeedbackSent(false); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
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
                  <Pressable key={opt.key} onPress={() => setFeedbackType(opt.key)} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <Text style={{ fontSize: 14, color: colors.textMuted }}>{opt.icon}</Text>
                      <Text style={{ fontSize: 15, color: colors.textPrimary }}>{opt.label}</Text>
                    </View>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: feedbackType === opt.key ? colors.brand : colors.textFaint, alignItems: 'center', justifyContent: 'center' }}>
                      {feedbackType === opt.key && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand }} />}
                    </View>
                  </Pressable>
                ))}
                <TextInput style={[s.modalInput, { height: 100, textAlignVertical: 'top', marginTop: 16 }]} value={feedbackMsg} onChangeText={setFeedbackMsg} placeholder="Cuéntanos qué pasó..." placeholderTextColor={colors.textFaint} multiline />
                <PrimaryButton label={feedbackLoading ? 'Enviando...' : 'Enviar'} disabled={!feedbackMsg.trim() || feedbackLoading} onPress={async () => {
                  if (!feedbackMsg.trim()) return;
                  setFeedbackLoading(true);
                  try {
                    const { data: { session } } = await supabase.auth.getSession();
                    const catMap = { problema: 'bug', mejora: 'feedback', conexion: 'reconexion' } as const;
                    await fetch(`${SUPABASE_URL}/functions/v1/send-feedback`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
                      body: JSON.stringify({ message: feedbackMsg.trim(), category: catMap[feedbackType], context: { whoopStatus, plan: sub.plan } }),
                    });
                    setFeedbackSent(true);
                    setTimeout(() => { setFeedbackModal(false); setFeedbackSent(false); setFeedbackMsg(''); }, 2000);
                  } catch (e) { console.error('Feedback error:', e); }
                  setFeedbackLoading(false);
                }} />
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
      <Modal visible={planModal} animationType="slide" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Tu plan</Text>
              <Pressable onPress={() => setPlanModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
            </View>
            <Card style={{ padding: 14, marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{sub.plan || 'Pro + Coach'}</Text>
                <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>Pro + Coach</Text>
              </View>
              <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 4 }}>Período de prueba</Text>
            </Card>
            <View style={{ gap: 0 }}>
              {[
                { label: 'Inicio', value: user?.created_at ? user.created_at.split('T')[0] : '—' },
                { label: 'Próximo cobro', value: '—' },
                { label: 'Último pago', value: '—' },
                { label: 'Método de pago', value: '—' },
              ].map((row, i) => (
                <View key={row.label} style={[s.dataRow, i < 3 && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                  <Text style={s.rowLabel}>{row.label}</Text>
                  <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{row.value}</Text>
                </View>
              ))}
            </View>
            <View style={{ marginTop: 16 }}>
              {sub.paymentChannel === 'apple_iap' ? (
                <PrimaryButton label="Gestionar suscripción" onPress={() => { setPlanModal(false); Linking.openURL('itms-apps://apps.apple.com/account/subscriptions'); }} />
              ) : (
                <PrimaryButton label="Gestionar plan en crescen.app" onPress={() => { setPlanModal(false); checkout('coach'); }} />
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* Cancel subscription modal */}
      <Modal visible={cancelModal} animationType="fade" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cancelar suscripción</Text>
              <Pressable onPress={() => setCancelModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20 }}>
              Tu suscripción se mantendrá activa hasta el final del período ya pagado. No se realizará el próximo cobro.{'\n\n'}Puedes reactivar en cualquier momento desde esta misma pantalla.
            </Text>
            <PrimaryButton label="Confirmar cancelación" onPress={async () => {
              try {
                const { data: { session } } = await supabase.auth.getSession();
                const res = await fetch(`${SUPABASE_URL}/functions/v1/cancel-subscription`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
                });
                const data = await res.json();
                if (data.ok) {
                  setCancelModal(false);
                  setSavedOk(true); setTimeout(() => setSavedOk(false), 3000);
                }
              } catch {}
            }} />
          </View>
        </View>
      </Modal>

      {/* Logout confirmation modal */}
      <Modal visible={confirmAction === 'cerrar'} animationType="fade" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Cerrar sesión</Text>
              <Pressable onPress={() => setConfirmAction(null)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20 }}>
              ¿Seguro que quieres cerrar sesión? Tendrás que volver a ingresar tu email y contraseña para acceder.
            </Text>
            <PrimaryButton label="Cerrar sesión" onPress={() => { setConfirmAction(null); signOut(); }} />
          </View>
        </View>
      </Modal>

      {/* Delete account modal */}
      <Modal visible={deleteModal} animationType="fade" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Eliminar cuenta</Text>
              <Pressable onPress={() => setDeleteModal(false)}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
            </View>
            <Text style={{ fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 8 }}>
              Esta acción es irreversible. Se eliminarán:
            </Text>
            <View style={{ marginBottom: 20, gap: 6 }}>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Tu perfil y datos personales</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Historial de comidas y progreso</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Conexión a wearable</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Suscripción activa (se cancela)</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted }}>• Composición corporal e informes</Text>
            </View>
            <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', marginBottom: 20 }}>
              No podrás recuperar estos datos después de eliminar.
            </Text>
            <PrimaryButton label={deleteLoading ? 'Eliminando...' : 'Eliminar cuenta permanentemente'} disabled={deleteLoading} onPress={async () => {
              setDeleteLoading(true);
              try {
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) return;
                const res = await fetch(`${SUPABASE_URL}/functions/v1/delete-account`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
                });
                const data = await res.json();
                if (data.ok) {
                  // Account deleted server-side, sign out locally
                  await signOut();
                }
              } catch (e) { console.error('Delete account error:', e); }
              setDeleteLoading(false);
              setDeleteModal(false);
            }} />
          </View>
        </View>
      </Modal>

      {/* Nutri vinculacion modal */}
      <Modal visible={nutriModal} animationType="slide" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalCard}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <Text style={s.modalTitle}>Vincular nutricionista</Text>
              <Pressable onPress={() => { setNutriModal(false); setNutriCode(''); setNutriResult(null); }}><Text style={{ fontSize: 18, color: colors.textFaint }}>✕</Text></Pressable>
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
                const { data: { session } } = await supabase.auth.getSession();
                const res = await fetch(`${SUPABASE_URL}/functions/v1/nutri-invite`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
                  body: JSON.stringify({ action: 'redeem', code: nutriCode }),
                });
                const data = await res.json();
                if (data.ok) {
                  setNutriResult('✓ Vinculado con tu nutricionista');
                  setTimeout(() => { setNutriModal(false); setNutriCode(''); setNutriResult(null); }, 2000);
                } else {
                  setNutriResult(data.error || 'Error al vincular');
                }
              } catch { setNutriResult('Error de conexión'); }
              setNutriLoading(false);
            }} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

function RangeRow({ balanceMin, balanceMax, setBalanceMin, setBalanceMax, onSave }: { balanceMin: string; balanceMax: string; setBalanceMin: (v: string) => void; setBalanceMax: (v: string) => void; onSave: () => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <View style={s.rangeRow}>
      <Text style={s.rowLabel}>Rango objetivo</Text>
      {editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput style={s.rangeInput} value={balanceMin} onChangeText={setBalanceMin} keyboardType="numeric" autoFocus />
          <Text style={{ color: colors.textFaint }}>–</Text>
          <TextInput style={s.rangeInput} value={balanceMax} onChangeText={setBalanceMax} onBlur={() => { setEditing(false); onSave(); }} keyboardType="numeric" />
          <Text style={{ fontSize: 13, color: colors.textMuted }}>%</Text>
        </View>
      ) : (
        <Pressable onPress={() => setEditing(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={s.valDisplay}>{balanceMin}–{balanceMax}%</Text>
          <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
        </Pressable>
      )}
    </View>
  );
}

function ProtRow({ protKg, setProtKg, onSave, protGoal, weight }: { protKg: string; setProtKg: (v: string) => void; onSave: () => void; protGoal: number; weight: string }) {
  const [editing, setEditing] = useState(false);
  return (
    <View style={[s.dataRow, { borderBottomWidth: 0, flexDirection: 'column', alignItems: 'flex-start' }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%' }}>
        <Text style={s.rowLabel}>Proteína</Text>
        {editing ? (
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 4 }}>
            <TextInput style={[s.valInput, { width: 36 }]} value={protKg} onChangeText={setProtKg} onBlur={() => { setEditing(false); onSave(); }} keyboardType="decimal-pad" autoFocus />
            <Text style={s.unit}> g/kg</Text>
          </View>
        ) : (
          <Pressable onPress={() => setEditing(true)} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
            <Text style={s.valDisplay}>{protKg} g/kg</Text>
            <Text style={{ fontSize: 12, color: colors.textFaint }}>✎</Text>
          </Pressable>
        )}
      </View>
      <Text style={{ fontSize: 12, color: colors.textFaint, marginTop: 4, fontFamily: 'JetBrains Mono' }}>= {protGoal} g/día con {weight} kg</Text>
    </View>
  );
}

function DataRow({ label, value, unit, onChange, onBlur, border, last }: { label: string; value: string; unit: string; onChange: (v: string) => void; onBlur: () => void; border?: boolean; last?: boolean }) {
  const [editing, setEditing] = useState(false);
  return (
    <View style={[s.dataRow, !last && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
      <Text style={s.rowLabel}>{label}</Text>
      <Pressable onPress={() => setEditing(true)} style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6 }}>
        {editing ? (
          <TextInput style={s.valInput} value={value} onChangeText={onChange} onBlur={() => { setEditing(false); onBlur(); }} keyboardType="decimal-pad" autoFocus />
        ) : (
          <>
            <Text style={s.valDisplay}>{value}</Text>
            <Text style={s.unit}>{unit}</Text>
            <Text style={{ fontSize: 12, color: colors.textFaint, marginLeft: 4 }}>✎</Text>
          </>
        )}
        {editing && <Text style={s.unit}> {unit}</Text>}
      </Pressable>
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

  savedMsg: { textAlign: 'center', fontSize: 13, color: colors.ok, marginTop: 8, fontWeight: '600' },

  accountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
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
