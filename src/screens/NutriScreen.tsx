import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, RefreshControl, StyleSheet, Alert, ActivityIndicator, TextInput, Platform, BackHandler } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors } from '../theme';
import { useNutriSubscription } from '../hooks/useNutriSubscription';
import { useNutriInvite, NutriPatient, PatientDetail } from '../hooks/useNutriInvite';
import { NutriCheckoutScreen } from './NutriCheckoutScreen';
import { NutriPaywall } from './NutriPaywall';
import { NutriPatientDetail } from './NutriPatientDetail';
import { InviteCodeModal } from './InviteCodeModal';

type SubScreen = 'list' | 'detail' | 'checkout';

interface NutriScreenProps {
  onOpenConfig?: () => void;
  onLogout?: () => void;
}

export function NutriScreen({ onOpenConfig, onLogout }: NutriScreenProps) {
  const { status, daysLeft, canAddPatient, maxPatients, patientCount, sub, startTrial, refresh: refreshSub, loading: subLoading } = useNutriSubscription();
  const { patients, loading: patientsLoading, generate, unlinkPatient, fetchDashboard, fetchDetail, newControl, getControlHistory, refresh: refreshPatients } = useNutriInvite();

  const [subScreen, setSubScreen] = useState<SubScreen>('list');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [expandedPatientId, setExpandedPatientId] = useState<string | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<(PatientDetail & { periods?: any[] }) | null>(null);
  const [expandedLoading, setExpandedLoading] = useState(false);
  const [expandedHistory, setExpandedHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [networkError, setNetworkError] = useState(false);

  // First-time goals form state
  const [fichaMode, setFichaMode] = useState(false);
  const [fichaCalGoal, setFichaCalGoal] = useState('');
  const [fichaProtGoal, setFichaProtGoal] = useState('');
  const [fichaCarbGoal, setFichaCarbGoal] = useState('');
  const [fichaFatGoal, setFichaFatGoal] = useState('');
  const [fichaDate, setFichaDate] = useState('');
  const [fichaWeight, setFichaWeight] = useState('');
  const [fichaGoal, setFichaGoal] = useState('');
  const [fichaSaving, setFichaSaving] = useState(false);

  // Dashboard metrics
  const [dashboard, setDashboard] = useState<{ patients: { patient_id: string; patient_name: string; days_ok: number; days_total: number; score: number; control_date: string | null; days_since: number; control_number?: number }[] } | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);

  // Android hardware back button for sub-screens
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const handler = () => {
      if (subScreen === 'detail') {
        setSubScreen('list');
        setSelectedPatientId(null);
        setExpandedPatientId(null);
        setExpandedDetail(null);
        refreshPatients();
        fetchDashboard().then(setDashboard).catch(() => {});
        return true;
      }
      if (subScreen === 'checkout') {
        setSubScreen('list');
        return true;
      }
      return false;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);
    return () => subscription.remove();
  }, [subScreen]);

  React.useEffect(() => {
    if (status === 'trial' || status === 'active') {
      setDashboardLoading(true);
      fetchDashboard().then(setDashboard).catch(() => { setNetworkError(true); setTimeout(() => setNetworkError(false), 3000); }).finally(() => setDashboardLoading(false));
    } else {
      setDashboardLoading(false);
    }
  }, [status]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshSub(), refreshPatients(), fetchDashboard().then(setDashboard).catch(() => {})]);
    setRefreshing(false);
  };

  const handleTrialStarted = async () => {
    await refreshSub();
    setSubScreen('list');
  };

  const handleUnlink = (patient: NutriPatient) => {
    const name = patient.patient?.name || 'este paciente';
    Alert.alert(
      'Desvincular paciente',
      `¿Desvincular a ${name}? Su suscripción Crescen quedará sin efecto.`,
      [
        { text: 'Cancelar', style: 'cancel' },
        {
          text: 'Desvincular',
          style: 'destructive',
          onPress: async () => {
            if (patient.patient?.id) {
              await unlinkPatient(patient.patient.id);
            }
          },
        },
      ]
    );
  };

  const handleToggleExpand = async (patientId: string) => {
    if (expandedPatientId === patientId) {
      setExpandedPatientId(null);
      setExpandedDetail(null);
      setExpandedHistory([]);
      setShowHistory(false);
      setFichaMode(false);
      return;
    }
    setExpandedPatientId(patientId);
    setShowHistory(false);
    setFichaMode(false);

    // Try to build detail from cached list data (instant, no HTTP)
    const cached = patients.find(p => p.patient?.id === patientId);
    if (cached && cached.patient) {
      const localDetail = {
        profile: {
          name: cached.patient.name,
          weight: cached.patient.weight,
          height: cached.patient.height,
          age: cached.patient.age,
          goal: cached.patient.goal,
          prot_kg: cached.patient.prot_kg,
        },
        goals: {
          calorie_goal: cached.calorie_goal,
          protein_goal: cached.protein_goal,
          carb_goal: cached.carb_goal,
          fat_goal: cached.fat_goal,
          control_date: cached.control_date,
          notes: cached.notes,
        },
        food_logs: [],
        wearable_metrics: [],
        connection: null,
        periods: [],
      };
      setExpandedDetail(localDetail);
      setExpandedLoading(false);

      // If no goals, open ficha form
      if (!cached.calorie_goal && !cached.protein_goal) {
        setFichaMode(true);
        setFichaDate(new Date().toISOString().split('T')[0]);
      }

      // Load history in background (non-blocking)
      getControlHistory(patientId).then(h => setExpandedHistory(h)).catch(() => {});
      return;
    }

    // Fallback: fetch from server (for dashboard rows where we only have patient_id)
    setExpandedLoading(true);
    setExpandedDetail(null);
    setExpandedHistory([]);
    try {
      const data = await fetchDetail(patientId, 7, true);
      setExpandedDetail(data);
      setExpandedHistory(data.periods || []);
      if (!data.goals.calorie_goal && !data.goals.protein_goal) {
        setFichaMode(true);
        setFichaDate(new Date().toISOString().split('T')[0]);
      }
    } catch (e) {
      setExpandedDetail(null);
    }
    setExpandedLoading(false);
  };

  const handleSaveFicha = async (patientId: string) => {
    if (!fichaDate) return;
    setFichaSaving(true);
    try {
      await newControl(patientId, {
        control_date: fichaDate,
        calorie_goal: fichaCalGoal ? parseInt(fichaCalGoal) : undefined,
        protein_goal: fichaProtGoal ? parseInt(fichaProtGoal) : undefined,
        carb_goal: fichaCarbGoal ? parseInt(fichaCarbGoal) : undefined,
        fat_goal: fichaFatGoal ? parseInt(fichaFatGoal) : undefined,
        weight: fichaWeight || undefined,
        goal: fichaGoal || undefined,
      });
      // Reload detail + history (single call)
      const data = await fetchDetail(patientId, 7, true);
      setExpandedDetail(data);
      setExpandedHistory(data.periods || []);
      setFichaMode(false);
    } catch (e) {}
    setFichaSaving(false);
  };

  const handleLoadHistory = async (patientId: string) => {
    if (showHistory) { setShowHistory(false); return; }
    // History already loaded with the detail call
    if (expandedHistory.length > 0) {
      setShowHistory(true);
      return;
    }
    const history = await getControlHistory(patientId);
    setExpandedHistory(history);
    setShowHistory(true);
  };

  // ─── Shared expanded inline content renderer ───
  const renderExpandedContent = (patientId: string) => {
    // Get periods with weight data (regardless of closed_at) — sorted desc
    const periodsWithWeight = expandedHistory.filter((h: any) => h.weight != null);
    const currentControlNum = expandedHistory.length;
    // Most recent period with weight = the last measurement
    const lastMeasurement = periodsWithWeight.length > 0 ? periodsWithWeight[0] : null;
    const prevMeasurement = periodsWithWeight.length > 1 ? periodsWithWeight[1] : null;
    const measurementNum = periodsWithWeight.length > 0 ? expandedHistory.indexOf(periodsWithWeight[0]) + 1 : 0;
    const lastWeight = lastMeasurement?.weight;
    const prevWeight = prevMeasurement?.weight;

    // Weight trend
    let trendArrow = '';
    let trendText = '';
    let trendColor = colors.textFaint;
    if (lastWeight && prevWeight) {
      const diff = lastWeight - prevWeight;
      const absDiff = Math.abs(diff).toFixed(1);
      const goal = expandedDetail?.profile?.goal;
      if (diff > 0.05) {
        trendArrow = '▲';
        trendText = `${absDiff} kg`;
        trendColor = goal === 'deficit' ? colors.brand : goal === 'super' ? colors.ok : colors.textMuted;
      } else if (diff < -0.05) {
        trendArrow = '▼';
        trendText = `${absDiff} kg`;
        trendColor = goal === 'deficit' ? colors.ok : goal === 'super' ? colors.brand : colors.textMuted;
      } else {
        trendArrow = '–';
        trendText = '';
        trendColor = colors.textFaint;
      }
    }

    const goalLabel = expandedDetail?.profile?.goal === 'deficit' ? 'DÉFICIT' : expandedDetail?.profile?.goal === 'super' ? 'SUPERÁVIT' : 'MANTENCIÓN';

    return (
      <View style={s.expandedSection}>
        {expandedLoading ? (
          <ActivityIndicator color={colors.textMuted} size="small" style={{ paddingVertical: 12 }} />
        ) : expandedDetail ? (
          <>
            {/* 1. Metas actuales (accionable, va primero) */}
            {fichaMode ? (
              <View style={s.fichaForm}>
                <Text style={s.expandedGoalsTitle}>CREAR FICHA — OBJETIVOS</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <View style={{ flex: 2 }}>
                    <Text style={s.fichaLabel}>Fecha</Text>
                    <TextInput style={s.fichaInput} value={fichaDate} onChangeText={setFichaDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.textFaint} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Peso</Text>
                    <TextInput style={s.fichaInput} value={fichaWeight} onChangeText={setFichaWeight} placeholder="kg" placeholderTextColor={colors.textFaint} keyboardType="decimal-pad" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Obj.</Text>
                    <TextInput style={s.fichaInput} value={fichaGoal} onChangeText={setFichaGoal} placeholder="déf" placeholderTextColor={colors.textFaint} />
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Kcal</Text>
                    <TextInput style={s.fichaInput} value={fichaCalGoal} onChangeText={setFichaCalGoal} placeholder="kcal" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Prot (g)</Text>
                    <TextInput style={s.fichaInput} value={fichaProtGoal} onChangeText={setFichaProtGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Carb (g)</Text>
                    <TextInput style={s.fichaInput} value={fichaCarbGoal} onChangeText={setFichaCarbGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.fichaLabel}>Fat (g)</Text>
                    <TextInput style={s.fichaInput} value={fichaFatGoal} onChangeText={setFichaFatGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
                  </View>
                </View>
                <Pressable style={[s.newControlBtnBrand, fichaSaving && { opacity: 0.6 }]} onPress={() => handleSaveFicha(patientId)} disabled={fichaSaving}>
                  <Text style={s.newControlBtnText}>{fichaSaving ? 'Guardando...' : 'Guardar ficha'}</Text>
                </Pressable>
              </View>
            ) : (
              <>
                {(expandedDetail.goals.calorie_goal || expandedDetail.goals.protein_goal) && (
                  <View style={s.expandedGoals}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                      <Text style={[s.expandedGoalsTitle, { marginBottom: 0 }]}>METAS ACTUALES</Text>
                      <View style={s.goalPill}>
                        <Text style={s.goalPillText}>{goalLabel}</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
                      {expandedDetail.goals.calorie_goal && <Text style={s.expandedGoalChip}>{expandedDetail.goals.calorie_goal} kcal</Text>}
                      {expandedDetail.goals.protein_goal && <Text style={s.expandedGoalChip}>{expandedDetail.goals.protein_goal}g prot</Text>}
                      {expandedDetail.goals.carb_goal && <Text style={s.expandedGoalChip}>{expandedDetail.goals.carb_goal}g carb</Text>}
                      {expandedDetail.goals.fat_goal && <Text style={s.expandedGoalChip}>{expandedDetail.goals.fat_goal}g fat</Text>}
                    </View>
                  </View>
                )}

                {/* 2. Última medición — #N with weight + trend arrow */}
                {(lastWeight || expandedDetail.profile.weight) && periodsWithWeight.length > 0 && (
                  <View style={{ marginBottom: 12 }}>
                    <Text style={s.expandedGoalsTitle}>ÚLTIMA MEDICIÓN · #{expandedHistory.length > 0 ? expandedHistory.length : 1}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10 }}>
                      <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 15, color: colors.textPrimary }}>{lastWeight || expandedDetail.profile.weight} kg</Text>
                      {trendArrow && trendArrow !== '–' && (
                        <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 13, color: trendColor }}>
                          {trendArrow} {trendText}
                        </Text>
                      )}
                      {trendArrow === '–' && prevWeight && (
                        <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textFaint }}>– sin cambio</Text>
                      )}
                    </View>
                  </View>
                )}

                {/* 3. Perfil — only stable data */}
                <View style={{ flexDirection: 'row', gap: 12, marginBottom: 12 }}>
                  <Text style={s.expandedChip}>{expandedDetail.profile.age || '—'} años</Text>
                  <Text style={s.expandedChip}>{expandedDetail.profile.height || '—'} cm</Text>
                </View>

                {/* CTA: Nuevo control (brand/red) */}
                <Pressable style={s.newControlBtnBrand} onPress={() => { setSelectedPatientId(patientId); setSubScreen('detail'); }}>
                  <Text style={s.newControlBtnText}>Nuevo control →</Text>
                </Pressable>

                {/* Historial disclosure (low hierarchy) */}
                <Pressable style={{ alignItems: 'center', paddingVertical: 10 }} onPress={() => handleLoadHistory(patientId)}>
                  <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.textMuted }}>
                    {showHistory ? '▲ Historial' : '▼ Historial'}
                  </Text>
                </Pressable>

                {/* Inline history */}
                {showHistory && expandedHistory.length > 0 && (
                  <View style={{ marginTop: 4 }}>
                    <View style={s.histRow}>
                      <Text style={[s.histCell, { flex: 0.5, fontSize: 9, color: colors.textFaint }]}>#</Text>
                      <Text style={[s.histCell, { flex: 2, fontSize: 9, color: colors.textFaint }]}>FECHA</Text>
                      <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>PESO</Text>
                      <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>KCAL</Text>
                      <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>PROT</Text>
                      <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>ADHER.</Text>
                    </View>
                    {expandedHistory.map((h, idx) => (
                      <View key={h.id} style={[s.histRow, { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.04)' }]}>
                        <Text style={[s.histCell, { flex: 0.5, color: colors.textFaint }]}>#{idx + 1}</Text>
                        <Text style={[s.histCell, { flex: 2, color: colors.textMuted }]}>{h.control_date}</Text>
                        <Text style={s.histCell}>{h.weight || '—'}</Text>
                        <Text style={s.histCell}>{h.calorie_goal || '—'}</Text>
                        <Text style={s.histCell}>{h.protein_goal || '—'}</Text>
                        <Text style={[s.histCell, { color: h.score !== null ? (h.score >= 70 ? colors.ok : h.score >= 40 ? '#F5A524' : colors.brand) : colors.textFaint }]}>
                          {h.score !== null ? `${h.score}%` : '—'}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
                {showHistory && expandedHistory.length === 0 && (
                  <Text style={{ fontSize: 12, color: colors.textFaint, marginTop: 4, textAlign: 'center' }}>Sin controles anteriores</Text>
                )}
              </>
            )}
          </>
        ) : (
          <Text style={{ fontSize: 12, color: colors.textFaint, paddingVertical: 8 }}>Error al cargar detalle</Text>
        )}
      </View>
    );
  };

  // ─── Loading state ───
  if (subLoading) {
    return (
      <View style={[s.container, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.brand} size="large" />
      </View>
    );
  }

  // ─── First visit: no subscription → show checkout ───
  if (status === 'none') {
    return (
      <NutriCheckoutScreen
        onTrialStarted={handleTrialStarted}
        onStartTrial={startTrial}
        trialUsed={false}
      />
    );
  }

  // ─── Sub-screen: checkout (from paywall) ───
  if (subScreen === 'checkout') {
    return (
      <NutriCheckoutScreen
        onBack={() => setSubScreen('list')}
        onTrialStarted={handleTrialStarted}
        onStartTrial={startTrial}
        currentPlan={sub?.plan}
        trialUsed={true}
      />
    );
  }

  // ─── Sub-screen: patient detail ───
  if (subScreen === 'detail' && selectedPatientId) {
    return (
      <NutriPatientDetail
        patientId={selectedPatientId}
        onBack={() => {
          setSubScreen('list');
          setSelectedPatientId(null);
          setExpandedPatientId(null);
          setExpandedDetail(null);
          // Refresh patients list + dashboard
          refreshPatients();
          fetchDashboard().then(setDashboard).catch(() => {});
        }}
        onSaved={() => {
          setSubScreen('list');
          setSelectedPatientId(null);
          setExpandedPatientId(null);
          setExpandedDetail(null);
          refreshPatients();
          fetchDashboard().then(setDashboard).catch(() => {});
        }}
      />
    );
  }

  // ─── Main: patient list ───
  const activePatients = patients.filter(p => p.status === 'active' || p.status === 'pending');
  const planLabels: Record<string, string> = { starter: 'Starter', growth: 'Growth', pro: 'Pro' };

  return (
    <View style={s.container}>
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.brand} />}
      >
        {/* Header */}
        <View style={s.header}>
          <View style={{ flex: 1 }}>
            <Text style={s.headerCount}>{patientCount}/{maxPatients} pacientes</Text>
          </View>
          <View style={s.headerBadges}>
            {/* Single merged pill: Plan · Status */}
            <Text style={s.mergedBadge}>
              {sub?.plan ? (planLabels[sub.plan] || sub.plan) : 'Trial'}
              {status === 'trial' ? ` · Trial ${daysLeft}d` : ''}
            </Text>
            {onOpenConfig && (
              <Pressable onPress={onOpenConfig} style={{ padding: 6 }}>
                <Svg width={20} height={20} viewBox="0 0 24 24">
                  <Path d="M12 15a3 3 0 100-6 3 3 0 000 6z" fill="none" stroke={colors.textMuted} strokeWidth={2} />
                  <Path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09A1.65 1.65 0 009 19.4a1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06A1.65 1.65 0 004.68 15a1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09A1.65 1.65 0 004.6 9a1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06A1.65 1.65 0 009 4.68a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06A1.65 1.65 0 0019.4 9a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" fill="none" stroke={colors.textMuted} strokeWidth={2} />
                </Svg>
              </Pressable>
            )}
          </View>
        </View>

        {/* Network error feedback */}
        {networkError && (
          <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.brand, textAlign: 'center', marginBottom: 8 }}>Error de conexión. Intenta de nuevo.</Text>
        )}

        {/* Dashboard metrics */}
        {dashboardLoading && (
          <View style={[s.dashCard, { alignItems: 'center', paddingVertical: 20 }]}>
            <ActivityIndicator color={colors.textMuted} size="small" />
          </View>
        )}
        {!dashboardLoading && dashboard && dashboard.patients.length > 0 && (
          <View style={s.dashCard}>
            {/* Column headers */}
            <View style={[s.dashRow, { paddingBottom: 4, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)', marginBottom: 4 }]}>
              <Text style={[s.dashPatient, { fontSize: 10, color: colors.textFaint }]}>PACIENTE</Text>
              <Text style={[s.dashPct, { fontSize: 10, color: colors.textFaint, width: 80 }]}>CONTROL</Text>
              <Text style={[s.dashPct, { fontSize: 10, color: colors.textFaint, width: 60 }]}>ADHERENCIA</Text>
            </View>
            {dashboard.patients.map((p, idx) => (
              <React.Fragment key={p.patient_id}>
                <Pressable style={s.dashRow} onPress={() => {
                  handleToggleExpand(p.patient_id);
                }}>
                  <Text style={s.dashPatient}>{p.patient_name || 'Paciente'}</Text>
                  <Text style={[s.dashPct, { width: 80, color: colors.textMuted, fontSize: 11 }]} numberOfLines={1}>#{p.control_number || 1} · {p.control_date ? p.control_date.slice(5) : '—'}</Text>
                  <Text style={[s.dashPct, { width: 60, color: p.score >= 70 ? colors.ok : p.score >= 40 ? '#F5A524' : colors.brand, fontSize: 11 }]} numberOfLines={1}>{p.days_ok}/{p.days_total} · {p.score}%</Text>
                </Pressable>
                {/* Inline expand from dashboard row */}
                {expandedPatientId === p.patient_id && renderExpandedContent(p.patient_id)}
              </React.Fragment>
            ))}
          </View>
        )}

        {/* Empty state — only show after patients loaded (dashboard can load in background) */}
        {patientsLoading ? (
          <View style={s.emptyState}>
            <ActivityIndicator color={colors.textMuted} size="small" />
            <Text style={[s.emptySubtitle, { marginTop: 12 }]}>Cargando pacientes...</Text>
          </View>
        ) : activePatients.length === 0 && !dashboardLoading && !dashboard?.patients?.length ? (
          <View style={s.emptyState}>
            <Text style={s.emptyTitle}>Sin pacientes</Text>
            <Text style={s.emptySubtitle}>Invita a tu primer paciente para empezar</Text>
          </View>
        ) : null}

        {/* Patient cards — expandable inline (exclude those already in dashboard) */}
        {activePatients
          .filter(p => !dashboard?.patients?.some(dp => dp.patient_id === p.patient?.id))
          .map((p) => (
          <View key={p.id} style={s.patientCard}>
            <Pressable
              onPress={() => {
                if (p.status === 'active' && p.patient?.id) {
                  handleToggleExpand(p.patient.id);
                }
              }}
              onLongPress={() => p.status === 'active' && handleUnlink(p)}
            >
              {p.status === 'active' && p.patient ? (
                <>
                  <View style={s.patientRow}>
                    <View style={s.patientAvatar}>
                      <Text style={s.avatarText}>{(p.patient.name || '?')[0].toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.patientName}>{p.patient.name || 'Sin nombre'}</Text>
                      <Text style={s.patientGoal}>
                        {p.patient.goal === 'deficit' ? 'Déficit' : p.patient.goal === 'super' ? 'Superávit' : 'Mantener'}
                        {p.calorie_goal ? ` · ${p.calorie_goal} kcal` : ''}
                      </Text>
                    </View>
                    <Text style={s.chevron}>{expandedPatientId === p.patient.id ? '▾' : '›'}</Text>
                  </View>
                </>
              ) : (
                <View style={s.pendingRow}>
                  <View style={[s.patientAvatar, { backgroundColor: 'rgba(245,165,36,0.12)' }]}>
                    <Text style={[s.avatarText, { color: '#F5A524' }]}>?</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.pendingLabel}>Invitación pendiente</Text>
                    <Text style={s.pendingCode}>{p.invite_code}</Text>
                  </View>
                </View>
              )}
            </Pressable>

            {/* Expanded inline detail */}
            {p.status === 'active' && p.patient?.id && expandedPatientId === p.patient.id && renderExpandedContent(p.patient.id)}
          </View>
        ))}
        {/* Cupos disponibles (when list doesn't fill screen) */}
        {!patientsLoading && maxPatients - patientCount > 0 && (
          <View style={{ alignItems: 'center', paddingVertical: 30 }}>
            <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textFaint }}>
              {maxPatients - patientCount} cupos disponibles en tu plan
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Footer fijo: Invite button with borderTop */}
      <View style={s.inviteFooter}>
        <Pressable
          style={[s.inviteBtn, !canAddPatient && { opacity: 0.5 }]}
          onPress={() => setShowInviteModal(true)}
          disabled={!canAddPatient}
        >
          <Text style={s.inviteBtnText}>+ Invitar paciente</Text>
        </Pressable>
      </View>

      {/* Paywall overlay */}
      {(status === 'expired' || status === 'cancelled') && (
        <NutriPaywall
          reason={status === 'expired' ? 'trial_expired' : 'sub_expired'}
          onCheckout={() => setSubScreen('checkout')}
          onLogout={onLogout}
        />
      )}

      {/* Invite modal */}
      <InviteCodeModal
        visible={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        onGenerate={generate}
        disabled={!canAddPatient}
      />
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  scroll: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 20 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 },
  headerTitle: { fontFamily: 'Inter', fontWeight: '800', fontSize: 24, color: colors.textPrimary },
  headerCount: { fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 12, color: colors.textMuted, marginTop: 4 },
  headerBadges: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  mergedBadge: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '500',
    fontSize: 13,
    color: colors.textSecondary,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  emptyState: { alignItems: 'center', paddingVertical: 60 },
  emptyTitle: { fontFamily: 'Inter', fontWeight: '700', fontSize: 18, color: colors.textPrimary },
  emptySubtitle: { fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textMuted, marginTop: 8 },
  patientCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 10,
  },
  patientRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pendingRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  patientAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(226,35,26,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: colors.brand },
  patientName: { fontFamily: 'Inter', fontWeight: '600', fontSize: 15, color: colors.textPrimary },
  patientGoal: { fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 2 },
  chevron: { fontFamily: 'Inter', fontWeight: '300', fontSize: 20, color: colors.textFaint },
  pendingLabel: { fontFamily: 'Inter', fontWeight: '500', fontSize: 13, color: '#F5A524' },
  pendingCode: { fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 14, color: colors.textPrimary, marginTop: 2, letterSpacing: 2 },
  inviteFooter: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 20,
    paddingVertical: 14,
    backgroundColor: colors.bgScreen,
  },
  inviteBtn: {
    backgroundColor: colors.brand,
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
  },
  inviteBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },
  dashCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 16,
  },
  dashTitle: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  dashMetric: {
    flex: 1,
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 13,
    padding: 14,
    alignItems: 'center',
  },
  dashNum: { fontFamily: 'JetBrains Mono', fontWeight: '800', fontSize: 22, color: colors.ok },
  dashLabel: { fontFamily: 'Inter', fontWeight: '500', fontSize: 11, color: colors.textMuted, marginTop: 4 },
  dashRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: 8 },
  dashPatient: { fontFamily: 'Inter', fontWeight: '500', fontSize: 13, color: colors.textPrimary, flex: 1 },
  dashPct: { fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 13, width: 42, textAlign: 'right' },

  // Expanded inline detail styles
  expandedSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  expandedGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 },
  expandedItem: { width: '45%' },
  expandedLabel: { fontFamily: 'Inter', fontWeight: '400', fontSize: 11, color: colors.textMuted },
  expandedValue: { fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 13, color: colors.textPrimary, marginTop: 2 },
  expandedChip: { fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 11, color: colors.textSecondary },
  expandedGoals: { marginBottom: 12 },
  expandedGoalsTitle: { fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 9, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 6 },
  expandedGoalChip: { fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 11, color: colors.textSecondary },
  goalPill: {
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  goalPillText: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  newControlBtn: {
    backgroundColor: colors.ok,
    borderRadius: 11,
    paddingVertical: 10,
    alignItems: 'center',
  },
  newControlBtnBrand: {
    backgroundColor: colors.brand,
    borderRadius: 15,
    paddingVertical: 12,
    alignItems: 'center',
    shadowColor: '#E2231A',
    shadowOpacity: 0.30,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  newControlBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 13, color: '#fff' },
  historyToggleBtn: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 11,
    paddingVertical: 10,
    alignItems: 'center',
  },
  historyToggleBtnText: { fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: colors.textMuted },
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  histCell: { flex: 1, fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 11, color: colors.textPrimary, textAlign: 'center' },
  fichaForm: { marginBottom: 4 },
  fichaLabel: { fontFamily: 'Inter', fontWeight: '500', fontSize: 11, color: colors.textMuted, marginBottom: 4 },
  fichaInput: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 10,
    height: 38,
    paddingHorizontal: 10,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 13,
    color: colors.textPrimary,
  },
});
