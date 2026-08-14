import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, RefreshControl, StyleSheet, Alert, ActivityIndicator, TextInput, Platform, BackHandler } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { colors } from '../theme';
import { useAppStorage } from '../hooks/useAppStorage';
import { useNutriSubscription } from '../hooks/useNutriSubscription';
import { useNutriInvite, NutriPatient, PatientDetail } from '../hooks/useNutriInvite';
import { NutriCheckoutScreen } from './NutriCheckoutScreen';
import { NutriPaywall } from './NutriPaywall';
import { NutriPatientDetail } from './NutriPatientDetail';
import { InviteCodeModal } from './InviteCodeModal';
import { addBreadcrumb } from '../lib/sentry';

type SubScreen = 'list' | 'detail' | 'checkout';

interface NutriScreenProps {
  onOpenConfig?: () => void;
  onLogout?: () => void;
  initialScreen?: SubScreen;
  onCloseCheckout?: () => void;
}

export function NutriScreen({ onOpenConfig, onLogout, initialScreen, onCloseCheckout }: NutriScreenProps) {
  const { profile } = useAppStorage();
  const { status, daysLeft, canAddPatient, maxPatients, patientCount, sub, startTrial, refresh: refreshSub, loading: subLoading } = useNutriSubscription();
  const { patients, loading: patientsLoading, generate, unlinkPatient, fetchDashboard, fetchDetail, newControl, getControlHistory, editControl, deleteControl, refresh: refreshPatients } = useNutriInvite();

  const [subScreen, setSubScreen] = useState<SubScreen>(initialScreen || 'list');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [isNewControl, setIsNewControl] = useState(false);
  const [expandedPatientId, setExpandedPatientId] = useState<string | null>(null);
  const [expandedDetail, setExpandedDetail] = useState<(PatientDetail & { periods?: any[] }) | null>(null);
  const [expandedLoading, setExpandedLoading] = useState(false);
  const [expandedHistory, setExpandedHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [networkError, setNetworkError] = useState(false);

  // First-time goals — removed, use Nuevo control screen instead

  // Dashboard metrics
  const [dashboard, setDashboard] = useState<{ patients: { patient_id: string; patient_name: string; days_ok: number; days_total: number; score: number; control_date: string | null; days_since: number; control_number?: number }[] } | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);

  // DIAGNOSTIC: log render state to identify hooks violation source
  const renderCountRef = React.useRef(0);
  renderCountRef.current += 1;
  // This useEffect should be hook #20 in the component — if it ever changes, we have the culprit
  React.useEffect(() => {
    addBreadcrumb({
      category: 'nutri-hooks',
      message: `NutriScreen render #${renderCountRef.current}: subScreen=${subScreen}, expandedPatientId=${expandedPatientId}, status=${status}, subLoading=${subLoading}, patientsLoading=${patientsLoading}`,
      level: 'info',
    });
  });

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
      // Load dashboard in parallel — don't block patient list
      fetchDashboard().then(setDashboard).catch(() => { setNetworkError(true); setTimeout(() => setNetworkError(false), 3000); }).finally(() => setDashboardLoading(false));
    } else {
      setDashboardLoading(false);
    }
  }, [status, patientsLoading]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshSub(), refreshPatients(), fetchDashboard().then(setDashboard).catch(() => {})]);
    setRefreshing(false);
  };

  const handleTrialStarted = async () => {
    await refreshSub();
    setSubScreen('list');
  };

  const handleUnlink = async (patient: NutriPatient) => {
    const name = patient.patient?.name || 'este paciente';
    const doUnlink = Platform.OS === 'web'
      ? confirm(`¿Desvincular a ${name}? Su suscripción Crescen quedará sin efecto.`)
      : await new Promise<boolean>(resolve => Alert.alert(
          'Desvincular paciente',
          `¿Desvincular a ${name}? Su suscripción Crescen quedará sin efecto.`,
          [
            { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Desvincular', style: 'destructive', onPress: () => resolve(true) },
          ]
        ));
    if (!doUnlink) return;
    if (patient.patient?.id) {
      await unlinkPatient(patient.patient.id);
      refreshPatients();
      refreshSub();
      fetchDashboard().then(setDashboard).catch(() => {});
    }
  };

  const handleToggleExpand = async (patientId: string) => {
    if (expandedPatientId === patientId) {
      setExpandedPatientId(null);
      setExpandedDetail(null);
      setExpandedHistory([]);
      setShowHistory(false);
      setMenuOpen(false);
      return;
    }
    setExpandedPatientId(patientId);
    setShowHistory(false);
    setMenuOpen(false);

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
    } catch (e) {
      setExpandedDetail(null);
    }
    setExpandedLoading(false);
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
    const dashPatient = dashboard?.patients.find(p => p.patient_id === patientId);
    const goalLabel = expandedDetail?.profile?.goal === 'deficit' ? 'DÉFICIT' : expandedDetail?.profile?.goal === 'super' ? 'SUPERÁVIT' : 'MANTENCIÓN';
    const historyCount = expandedHistory.length;
    const currentPeriod = expandedHistory.find((h: any) => h.closed_at == null);

    const handleMenuAction = async (action: 'edit' | 'delete' | 'unlink') => {
      setMenuOpen(false);
      if (action === 'edit') { setSelectedPatientId(patientId); setIsNewControl(false); setSubScreen('detail'); return; }
      if (action === 'delete') {
        let cp = expandedHistory.find((h: any) => h.closed_at == null);
        if (!cp) { const periods = await getControlHistory(patientId); setExpandedHistory(periods); cp = periods.find((h: any) => h.closed_at == null); }
        if (!cp) return;
        const doDelete = Platform.OS === 'web' ? confirm('¿Eliminar el control en curso?') : await new Promise<boolean>(resolve => Alert.alert('Eliminar control', '¿Eliminar el control en curso?', [{ text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) }, { text: 'Eliminar', style: 'destructive', onPress: () => resolve(true) }]));
        if (!doDelete) return;
        await deleteControl(patientId, cp.id);
        const updated = await getControlHistory(patientId); setExpandedHistory(updated);
        const data = await fetchDetail(patientId, 7, true); setExpandedDetail(data);
        refreshPatients(); fetchDashboard().then(setDashboard).catch(() => {});
      }
      if (action === 'unlink') {
        const name = expandedDetail?.profile?.name || 'este paciente';
        const doUnlink = Platform.OS === 'web' ? confirm(`¿Desvincular a ${name}?`) : await new Promise<boolean>(resolve => Alert.alert('Desvincular', `¿Desvincular a ${name}? Su plan quedará sin efecto.`, [{ text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) }, { text: 'Desvincular', style: 'destructive', onPress: () => resolve(true) }]));
        if (!doUnlink) return;
        await unlinkPatient(patientId); setExpandedPatientId(null); setExpandedDetail(null);
        refreshPatients(); refreshSub(); fetchDashboard().then(setDashboard).catch(() => {});
      }
    };

    return (
      <View style={[s.expandedSection, { position: 'relative' as any, zIndex: 1 }]}>
        {expandedLoading ? (
          <ActivityIndicator color={colors.textMuted} size="small" style={{ paddingVertical: 12 }} />
        ) : expandedDetail ? (
          <>
            {/* ─── ADHERENCIA ─── */}
            <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 11, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6 }}>ADHERENCIA</Text>
            {dashPatient ? (
              <View style={{ marginBottom: 4 }}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                  <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 34, color: colors.textMuted }}>
                    {dashPatient.days_ok}/{dashPatient.days_total}
                  </Text>
                  <Text style={{ fontFamily: 'Inter', fontWeight: '700', fontSize: 15, color: colors.textPrimary }}>
                    días en objetivo
                  </Text>
                </View>
                {dashPatient.days_total < 3 && (
                  <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textMuted, marginTop: 4, lineHeight: 18 }}>
                    Datos insuficientes: se calcula a partir de 3 días registrados.
                  </Text>
                )}
              </View>
            ) : null}

            {/* ─── SEPARADOR ─── */}
            <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 14 }} />

            {/* ─── PLAN VIGENTE ─── */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 11, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.8 }}>PLAN VIGENTE</Text>
              <Pressable onPress={() => setMenuOpen(!menuOpen)} style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.06)', alignItems: 'center', justifyContent: 'center' }} hitSlop={6}>
                <Text style={{ fontFamily: 'Inter', fontSize: 16, color: colors.textMuted, marginTop: -2 }}>···</Text>
              </Pressable>
            </View>

            {(expandedDetail.goals.protein_goal || expandedDetail.goals.control_date) ? (
              <View style={{ marginBottom: 14 }}>
                {/* Zona + rango — dominante */}
                <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '800', fontSize: 22, color: colors.textPrimary, marginBottom: 4 }}>
                  {goalLabel}{currentPeriod?.balance_min && currentPeriod?.balance_max ? ` ${currentPeriod.balance_min}–${currentPeriod.balance_max}%` : ''}
                </Text>

                {/* Referencia calórica (solo si existe) */}
                {currentPeriod?.calorie_goal ? (
                  <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.brandBlue, marginBottom: 10 }}>
                    Ref. {currentPeriod.calorie_goal.toLocaleString()} kcal / día
                  </Text>
                ) : null}

                {/* Macros en cajas */}
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                  {[
                    { label: 'PROT', value: expandedDetail.goals.protein_goal },
                    { label: 'CARB', value: expandedDetail.goals.carb_goal },
                    { label: 'GRASA', value: expandedDetail.goals.fat_goal },
                  ].filter(m => m.value).map(m => (
                    <View key={m.label} style={{ flex: 1, borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 }}>
                      <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 10, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4 }}>{m.label}</Text>
                      <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 16, color: colors.textPrimary }}>{m.value} g</Text>
                    </View>
                  ))}
                </View>

                {/* Línea de contexto: fecha + g/kg derivado + cambio de peso */}
                {expandedDetail.goals.control_date && (() => {
                  const d = new Date(expandedDetail.goals.control_date + 'T12:00:00');
                  const dateStr = `${d.getDate()} ${['ENE','FEB','MAR','ABR','MAY','JUN','JUL','AGO','SEP','OCT','NOV','DIC'][d.getMonth()]}`;
                  const currentWeight = expandedDetail.profile?.weight;
                  const protG = expandedDetail.goals.protein_goal;
                  const derivedGKg = protG && currentWeight ? (protG / currentWeight).toFixed(1) : null;
                  const controlWeight = currentPeriod?.weight;
                  const weightChanged = controlWeight && currentWeight && Math.abs(currentWeight - controlWeight) >= 0.5;
                  const parts = [`DEFINIDO ${dateStr}`];
                  if (derivedGKg) parts.push(`${derivedGKg} G/KG`);
                  parts.push(weightChanged ? `PESO ACTUAL ${currentWeight} KG` : 'SIN CAMBIOS');
                  return (
                    <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 10, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                      {parts.join(' · ')}
                    </Text>
                  );
                })()}
              </View>
            ) : (
              <View style={{ marginBottom: 14 }}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textMuted }}>Sin control activo — creá uno para prescribir zona y metas.</Text>
              </View>
            )}

            {/* ─── ACCIÓN PRINCIPAL ─── */}
            <Pressable style={s.newControlBtnBrand} onPress={() => { setSelectedPatientId(patientId); setIsNewControl(true); setSubScreen('detail'); }}>
              <Text style={s.newControlBtnText}>Nuevo control</Text>
            </Pressable>

            {/* ─── HISTORIAL (fila tocable) ─── */}
            {historyCount > 0 && (
              <Pressable style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, marginTop: 6 }} onPress={() => handleLoadHistory(patientId)}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 15, color: colors.textPrimary }}>Historial de controles</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 13, color: colors.textMuted }}>{historyCount}</Text>
                  <Text style={{ fontFamily: 'Inter', fontSize: 16, color: colors.textFaint }}>{showHistory ? '∨' : '›'}</Text>
                </View>
              </Pressable>
            )}
            {showHistory && expandedHistory.length > 0 && (
              <View style={{ marginTop: 2 }}>
                {expandedHistory.map((h: any, idx: number) => (
                  <View key={h.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 5, borderTopWidth: idx > 0 ? 1 : 0, borderTopColor: 'rgba(255,255,255,0.04)' }}>
                    <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 11, color: colors.textFaint, width: 24 }}>#{idx + 1}</Text>
                    <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textMuted, flex: 1 }}>{(() => { const d = new Date(h.control_date + 'T12:00:00'); return `${d.getDate()} ${['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][d.getMonth()]}`; })()}</Text>
                    <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 13, color: h.closed_at ? (h.score !== null ? (h.score >= 70 ? colors.ok : h.score >= 40 ? '#F5A524' : colors.textFaint) : colors.textFaint) : colors.brandBlue, width: 60, textAlign: 'right' }}>
                      {h.closed_at ? (h.score !== null ? `${h.score}%` : '—') : 'En curso'}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </>
        ) : (
          <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textFaint, paddingVertical: 8 }}>Error al cargar detalle</Text>
        )}

        {/* ─── MENU OVERLAY ─── */}
        {menuOpen && (
          <>
            <Pressable onPress={() => setMenuOpen(false)} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 500, elevation: 50 }} />
            <View style={{ position: 'absolute', top: 60, right: 4, zIndex: 501, elevation: 51, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', borderRadius: 12, paddingVertical: 4, minWidth: 200, shadowColor: '#000', shadowOpacity: 0.8, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } }}>
              <Pressable style={{ paddingVertical: 11, paddingHorizontal: 16 }} onPress={() => handleMenuAction('edit')}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.textPrimary }}>Editar control</Text>
              </Pressable>
              <Pressable style={{ paddingVertical: 11, paddingHorizontal: 16 }} onPress={() => handleMenuAction('delete')}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.textMuted }}>Eliminar control</Text>
              </Pressable>
              <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginHorizontal: 12, marginVertical: 4 }} />
              <Pressable style={{ paddingVertical: 11, paddingHorizontal: 16 }} onPress={() => handleMenuAction('unlink')}>
                <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.brand }}>Desvincular</Text>
              </Pressable>
            </View>
          </>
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
        onPurchaseSuccess={async () => { await refreshSub(); setSubScreen('list'); }}
      />
    );
  }

  // ─── Sub-screen: checkout (from paywall) ───
  if (subScreen === 'checkout') {
    return (
      <NutriCheckoutScreen
        onBack={() => { if (onCloseCheckout) onCloseCheckout(); else setSubScreen('list'); }}
        onTrialStarted={handleTrialStarted}
        onStartTrial={startTrial}
        currentPlan={status === 'active' ? sub?.plan : null}
        trialUsed={true}
        onPurchaseSuccess={() => { if (onCloseCheckout) onCloseCheckout(); else setSubScreen('list'); refreshSub(); }}
      />
    );
  }

  // ─── Sub-screen: patient detail ───
  if (subScreen === 'detail' && selectedPatientId) {
    return (
      <NutriPatientDetail
        patientId={selectedPatientId}
        isNew={isNewControl}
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
              <Pressable onPress={onOpenConfig} style={{ width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', alignItems: 'center', justifyContent: 'center' }}>
                <View style={{ width: 16, height: 16, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted }} />
              </Pressable>
            )}
          </View>
        </View>

        {/* Network error feedback */}
        {networkError && (
          <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.brand, textAlign: 'center', marginBottom: 8 }}>Error de conexión. Intenta de nuevo.</Text>
        )}

        {/* Dashboard metrics */}
        {(dashboardLoading || patientsLoading) && (
          <View style={[s.dashCard, { alignItems: 'center', paddingVertical: 20 }]}>
            <ActivityIndicator color={colors.textMuted} size="small" />
            <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.textFaint, marginTop: 10 }}>Cargando pacientes...</Text>
          </View>
        )}
        {!dashboardLoading && !patientsLoading && dashboard && dashboard.patients.length > 0 && (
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
                  <Text style={[s.dashPct, { width: 80, color: colors.textMuted, fontSize: 11 }]} numberOfLines={1}>#{p.control_number || 1} · {p.control_date ? (() => { const d = new Date(p.control_date + 'T12:00:00'); return `${d.getDate()} ${['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][d.getMonth()]}`; })() : '—'}</Text>
                  {/* Hide adherence column when this patient is expanded (avoids duplication) */}
                  {expandedPatientId !== p.patient_id && (
                    <Text style={[s.dashPct, { width: 60, color: p.days_total < 3 ? colors.textMuted : p.score >= 70 ? colors.ok : p.score >= 40 ? '#F5A524' : colors.brand, fontSize: 11 }]} numberOfLines={1}>{p.days_ok}/{p.days_total}{p.days_total >= 3 ? ` · ${p.score}%` : ''}</Text>
                  )}
                </Pressable>
                {/* Inline expand from dashboard row */}
                {expandedPatientId === p.patient_id && renderExpandedContent(p.patient_id)}
              </React.Fragment>
            ))}
          </View>
        )}

        {/* Empty state — only show after patients loaded */}
        {!patientsLoading && !dashboardLoading && activePatients.length === 0 && !dashboard?.patients?.length ? (
          <View style={s.emptyState}>
            <Text style={s.emptyTitle}>Sin pacientes</Text>
            <Text style={s.emptySubtitle}>Invita a tu primer paciente para empezar</Text>
            <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.textFaint, marginTop: 16, textAlign: 'center', lineHeight: 17, paddingHorizontal: 20 }}>
              El objetivo y el rango se definen para cada paciente, desde su ficha.
            </Text>
            {!profile?.wearableModel && (
              <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.textFaint, marginTop: 12, textAlign: 'center', lineHeight: 17, paddingHorizontal: 20 }}>
                No estás visualizando tus propias métricas de balance. Para hacerlo, conecta un wearable desde Configuración.
              </Text>
            )}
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
