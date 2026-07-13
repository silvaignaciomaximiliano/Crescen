import React, { useState, useEffect, useCallback } from 'react';
import { View, Text, ScrollView, Pressable, TextInput, StyleSheet, ActivityIndicator, RefreshControl } from 'react-native';
import { colors, radius, space } from '../theme';
import { SegmentedControl } from '../ui/SegmentedControl';
import { Card } from '../ui/Card';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useAuth } from '../hooks/useAuth';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAppStorage } from '../hooks/useAppStorage';
import { useFoodLog, cycleToDateKey } from '../hooks/useFoodLog';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { fmtNum } from '../utils/format';
import Svg, { Path } from 'react-native-svg';

const DAY_NAMES = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
const MONTH_NAMES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const PERIODS = ['Semana', 'Mes', '3M', '6M'];
const PERIOD_DAYS = [7, 30, 90, 180];
const MANT_THRESHOLD = 150; // ±kcal para zona de mantención

/** Calcula balance + palabra + si está en objetivo */
function dayBalance(kcalIng: number, kcalBurned: number, goal: string, balMin: number, balMax: number): { bal: number; word: string; inGoal: boolean } {
  const bal = kcalIng - kcalBurned;
  let word: string;
  if (bal <= -MANT_THRESHOLD) word = 'Déficit';
  else if (bal >= MANT_THRESHOLD) word = 'Superávit';
  else word = 'Mantención';
  // En objetivo: depende del goal del usuario
  let inGoal = false;
  if (goal === 'deficit') inGoal = word === 'Déficit';
  else if (goal === 'super') inGoal = word === 'Superávit';
  else inGoal = word === 'Mantención';
  return { bal, word, inGoal };
}

function localDateKey(offset = 0) {
  const d = new Date();
  const o = d.getTimezoneOffset();
  const local = new Date(d.getTime() - o * 60 * 1000 - offset * 86400 * 1000);
  return local.toISOString().split('T')[0];
}

interface Props { onOpenConfig: () => void; initialSection?: 'calorias' | 'proteina' | null; onSectionViewed?: () => void; }
interface DayMetric { date: string; kcalIng: number; kcalBurned: number; prot: number; }
interface GroupedRow { label: string; sub: string; kcalIng: number; kcalBurned: number; prot: number; daysCount: number; daysInGoalCal: number; daysInGoalProt: number; }

/** Agrupa métricas diarias según el período seleccionado */
function groupData(data: DayMetric[], periodIdx: number, balMin: number, balMax: number, protGoal: number): GroupedRow[] {
  // El "hoy" es la fecha más reciente en los datos (ciclo Whoop, no calendario)
  const todayDate = data.length > 0 ? data[data.length - 1].date : localDateKey();

  // Semana → día a día
  if (periodIdx === 0) {
    return data.map(d => {
      const dateObj = new Date(d.date + 'T12:00:00');
      const label = d.date === todayDate ? 'Hoy' : `${DAY_NAMES[dateObj.getDay()]} ${dateObj.getDate()}`;
      return { label, sub: '', kcalIng: d.kcalIng, kcalBurned: d.kcalBurned, prot: d.prot, daysCount: 1, daysInGoalCal: 0, daysInGoalProt: 0 };
    });
  }

  // Mes → por semanas (Sem 1, Sem 2, ...)
  if (periodIdx === 1) {
    const weeks: { label: string; sub: string; days: DayMetric[] }[] = [];
    const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date));
    for (let i = 0; i < sorted.length; i += 7) {
      const chunk = sorted.slice(i, i + 7);
      const weekNum = Math.floor(i / 7) + 1;
      const first = new Date(chunk[0].date + 'T12:00:00');
      const last = new Date(chunk[chunk.length - 1].date + 'T12:00:00');
      const sub = `${first.getDate()}-${last.getDate()} ${MONTH_NAMES[last.getMonth()]}`;
      weeks.push({ label: `Sem ${weekNum}`, sub, days: chunk });
    }
    return weeks.map(w => {
      const daysInGoalCal = w.days.filter(d => {
        if (d.kcalBurned <= 0 || d.kcalIng <= 0) return false;
        return dayBalance(d.kcalIng, d.kcalBurned, 'deficit', balMin, balMax).inGoal;
      }).length;
      const daysInGoalProt = w.days.filter(d => {
        if (d.prot <= 0) return false;
        return Math.round(d.prot / protGoal * 100) >= 80;
      }).length;
      return {
        label: w.label, sub: w.sub,
        kcalIng: w.days.reduce((s, d) => s + d.kcalIng, 0),
        kcalBurned: w.days.reduce((s, d) => s + d.kcalBurned, 0),
        prot: w.days.reduce((s, d) => s + d.prot, 0),
        daysCount: w.days.length, daysInGoalCal, daysInGoalProt,
      };
    });
  }

  // 3M y 6M → por mes
  const months: { label: string; days: DayMetric[] }[] = [];
  const monthMap: Record<string, DayMetric[]> = {};
  const monthOrder: string[] = [];
  const sorted = [...data].sort((a, b) => b.date.localeCompare(a.date));
  sorted.forEach(d => {
    const dateObj = new Date(d.date + 'T12:00:00');
    const key = MONTH_NAMES[dateObj.getMonth()];
    if (!monthMap[key]) { monthMap[key] = []; monthOrder.push(key); }
    monthMap[key].push(d);
  });
  monthOrder.forEach(key => months.push({ label: key, days: monthMap[key] }));

  return months.map(m => {
    const daysInGoalCal = m.days.filter(d => {
      if (d.kcalBurned <= 0 || d.kcalIng <= 0) return false;
      return dayBalance(d.kcalIng, d.kcalBurned, 'deficit', balMin, balMax).inGoal;
    }).length;
    const daysInGoalProt = m.days.filter(d => {
      if (d.prot <= 0) return false;
      return Math.round(d.prot / protGoal * 100) >= 80;
    }).length;
    return {
      label: m.label, sub: `${m.days.length} días`,
      kcalIng: m.days.reduce((s, d) => s + d.kcalIng, 0),
      kcalBurned: m.days.reduce((s, d) => s + d.kcalBurned, 0),
      prot: m.days.reduce((s, d) => s + d.prot, 0),
      daysCount: m.days.length, daysInGoalCal, daysInGoalProt,
    };
  });
}

export function ProgresoScreen({ onOpenConfig, initialSection, onSectionViewed }: Props) {
  const { getValidToken } = useWhoopAuth();
  const { user } = useAuth();
  const { getHistory } = useFoodLog();
  const { profile } = useAppStorage();
  // Trigger wearable sync when Progreso mounts (ensures wearable_daily_metrics is fresh)
  const { metrics: _wMetrics, loading: wearableLoading } = useWearableMetrics();

  const [subTab, setSubTab] = useState(0); // 0=Nutrición, 1=Composición
  const [period, setPeriod] = useState(0); // index into PERIODS
  const [data, setData] = useState<DayMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [expandCal, setExpandCal] = useState(true);
  const [expandProt, setExpandProt] = useState(false);

  // Navigate to specific section when coming from Hoy
  React.useEffect(() => {
    if (initialSection === 'calorias') { setExpandCal(true); setExpandProt(false); setSubTab(0); onSectionViewed?.(); }
    else if (initialSection === 'proteina') { setExpandProt(true); setExpandCal(false); setSubTab(0); onSectionViewed?.(); }
  }, [initialSection]);

  const protGoal = Math.round(parseFloat(profile?.weight ?? '75') * parseFloat(profile?.protKg ?? '2'));
  const goal = profile?.goal ?? 'deficit';
  const defaultMin = goal === 'super' ? 110 : goal === 'manten' ? 90 : 70;
  const defaultMax = goal === 'super' ? 130 : goal === 'manten' ? 110 : 90;
  const balMin = parseInt(profile?.balanceMin ?? String(defaultMin)) || defaultMin;
  const balMax = parseInt(profile?.balanceMax ?? String(defaultMax)) || defaultMax;

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    try {
      const days = PERIOD_DAYS[period];
      const foodHistory = await getHistory(days);

      // Limitar al día de creación de cuenta (no mostrar datos previos)
      const accountCreated = user?.created_at ? user.created_at.split('T')[0] : null;

      // Determinar el "hoy Whoop" = fecha del ciclo activo (último registro wearable)
      let whoopToday = localDateKey();
      if (user) {
        const { data: latestMetric } = await supabase
          .from('wearable_daily_metrics')
          .select('metric_date')
          .eq('user_id', user.id)
          .order('metric_date', { ascending: false })
          .limit(1)
          .single();
        if (latestMetric) whoopToday = latestMetric.metric_date;
      }

      // Read wearable metrics from DB
      let wearableData: Record<string, number> = {};
      if (user) {
        const fromKey = localDateKey(days - 1);
        const { data: wData } = await supabase
          .from('wearable_daily_metrics')
          .select('metric_date, calories_burned')
          .eq('user_id', user.id)
          .gte('metric_date', fromKey);
        if (wData) {
          wData.forEach((r: any) => { wearableData[r.metric_date] = Math.round(r.calories_burned ?? 0); });
        }
      }

      const mapped: DayMetric[] = foodHistory.map(day => ({
        date: day.date,
        kcalIng: day.foods.reduce((s, f) => s + f.kcal, 0),
        kcalBurned: wearableData[day.date] || 0,
        prot: day.foods.reduce((s, f) => s + f.prot, 0),
      }));

      // Solo mostrar datos desde la cuenta
      const filtered = mapped.filter(d => {
        if (accountCreated && d.date < accountCreated) return false;
        return true;
      });

      setData(filtered);
    } catch {}
    setLoading(false); setRefreshing(false);
  }, [period, getHistory, user]);

  // Reload data when wearable sync completes (ensures fresh calories_burned)
  // Load immediately on mount, then reload when sync finishes with new data
  const [initialLoaded, setInitialLoaded] = useState(false);
  useEffect(() => {
    if (!initialLoaded) {
      loadData();
      setInitialLoaded(true);
    } else if (!wearableLoading) {
      // Wearable sync finished — reload to pick up fresh calories_burned
      loadData();
    }
  }, [wearableLoading, period, loadData, initialLoaded]);

  // Calculations
  const daysWithData = data.filter(d => d.kcalIng > 0 || d.kcalBurned > 0);
  const daysWithBurn = data.filter(d => d.kcalBurned > 0 && d.kcalIng > 0);
  const calInGoal = daysWithBurn.filter(d => {
    const { inGoal } = dayBalance(d.kcalIng, d.kcalBurned, goal, balMin, balMax);
    return inGoal;
  }).length;
  const calTotal = daysWithBurn.length;
  const calPct = calTotal > 0 ? Math.round(calInGoal / calTotal * 100) : 0;

  const daysWithProt = data.filter(d => d.prot > 0);
  const protInGoal = daysWithProt.filter(d => Math.round(d.prot / protGoal * 100) >= 80).length;
  const protTotal = daysWithProt.length;
  const protPct = protTotal > 0 ? Math.round(protInGoal / protTotal * 100) : 0;

  const hasAnyData = daysWithData.length > 0;

  if (loading) return (<View style={[st.container, { alignItems: 'center', justifyContent: 'center' }]}><ActivityIndicator color={colors.brand} size="large" /></View>);

  return (
    <View style={st.container}>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={st.content} showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => loadData(true)} tintColor={colors.brand} />}>

        {/* Header */}
        <View style={st.header}>
          <Text style={st.headerTitle}>Progreso</Text>
          <Pressable style={st.cfgBtn} onPress={onOpenConfig}><View style={st.cfgIcon} /></Pressable>
        </View>

        {/* Segmented: Nutrición / Composición */}
        <SegmentedControl segments={['Nutrición', 'Composición']} active={subTab} onChange={setSubTab} />

        {subTab === 0 && (<>
          {/* Period selector */}
          <View style={st.periodRow}>
            {PERIODS.map((p, i) => (
              <Pressable key={p} style={[st.periodPill, i === period && st.periodActive]} onPress={() => setPeriod(i)}>
                <Text style={[st.periodText, i === period && st.periodTextActive]}>{p}</Text>
              </Pressable>
            ))}
          </View>

          {!hasAnyData && (
            <Card style={{ padding: 24, alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 15, fontWeight: '600', color: colors.textPrimary, textAlign: 'center' }}>Sin datos aún</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 19 }}>Registra comidas en la tab Hoy para ver tu progreso aquí.</Text>
            </Card>
          )}

          {hasAnyData && (<>
          {/* Calorías accordion */}
          <Card style={{ padding: 0 }}>
            <Pressable style={st.accHeader} onPress={() => setExpandCal(v => !v)}>
              <View>
                <Text style={st.accTitle}>Calorías</Text>
                <Text style={st.accSub}>DÍAS EN OBJETIVO</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text style={st.accNum}>{calInGoal}<Text style={st.accDenom}>/{calTotal}</Text></Text>
                <Text style={[st.accPct, { color: calPct >= 60 ? colors.ok : colors.warn }]}>{calPct}%</Text>
                <Svg width={16} height={16} viewBox="0 0 16 16"><Path d={expandCal ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
              </View>
            </Pressable>
            {expandCal && (
              <View style={st.accBody}>
                {groupData(data, period, balMin, balMax, protGoal).map((g, i, arr) => {
                  const isDaily = period === 0;
                  const noReg = g.kcalIng === 0;

                  if (isDaily) {
                    // Semana: día a día — formato: Label | comido / gasto | ±bal Word
                    const { bal, word, inGoal } = dayBalance(g.kcalIng, g.kcalBurned, goal, balMin, balMax);
                    const balColor = inGoal ? colors.ok : colors.warn;
                    return (
                      <View key={g.label} style={[st.dayRow, i < arr.length - 1 && st.dayBorder]}>
                        <Text style={[st.dayLabel, noReg && { color: colors.textFaint }]}>{g.label}</Text>
                        <Text style={st.dayVals}>
                          {noReg ? (g.kcalBurned > 0 ? `gasto ${fmtNum(g.kcalBurned)}` : '—') : `${fmtNum(g.kcalIng)} / ${fmtNum(g.kcalBurned)}`}
                        </Text>
                        {noReg
                          ? <Text style={st.dayNoReg}>sin registro</Text>
                          : <View style={st.dayResultCol}>
                              <Text style={[st.dayBal, { color: balColor }]}>{bal < 0 ? '−' : '+'}{fmtNum(Math.abs(bal))}</Text>
                              <Text style={[st.dayWord, { color: balColor }]}>{word}</Text>
                            </View>
                        }
                      </View>
                    );
                  } else {
                    // Mes/3M/6M: barra + días en objetivo
                    const barPct = g.daysCount > 0 ? Math.round(g.daysInGoalCal / g.daysCount * 100) : 0;
                    const barColor = barPct >= 60 ? colors.ok : barPct > 0 ? colors.warn : colors.textFaint;
                    return (
                      <View key={g.label} style={[st.groupRow, i < arr.length - 1 && st.dayBorder]}>
                        <View style={st.groupLabelCol}>
                          <Text style={st.groupLabel}>{g.label}</Text>
                          {g.sub ? <Text style={st.groupSub}>{g.sub}</Text> : null}
                        </View>
                        <View style={st.groupBarCol}>
                          <View style={st.groupBarTrack}>
                            <View style={[st.groupBarFill, { width: `${barPct}%`, backgroundColor: barColor }]} />
                          </View>
                        </View>
                        <Text style={[st.groupNum, { color: barColor }]}>{g.daysInGoalCal}<Text style={st.groupDenom}>/{g.daysCount}</Text></Text>
                      </View>
                    );
                  }
                })}
              </View>
            )}
          </Card>

          {/* Proteína accordion */}
          <Card style={{ padding: 0 }}>
            <Pressable style={st.accHeader} onPress={() => setExpandProt(v => !v)}>
              <View>
                <Text style={st.accTitle}>Proteína</Text>
                <Text style={st.accSub}>DÍAS EN OBJETIVO</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text style={st.accNum}>{protInGoal}<Text style={st.accDenom}>/{protTotal}</Text></Text>
                <Text style={[st.accPct, { color: protPct >= 60 ? colors.ok : colors.warn }]}>{protPct}%</Text>
                <Svg width={16} height={16} viewBox="0 0 16 16"><Path d={expandProt ? "M4 10l4-4 4 4" : "M4 6l4 4 4-4"} fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
              </View>
            </Pressable>
            {expandProt && (
              <View style={st.accBody}>
                {groupData(data.filter(d => d.prot > 0), period, balMin, balMax, protGoal).map((g, i, arr) => {
                  const isDaily = period === 0;

                  if (isDaily) {
                    const pct = protGoal > 0 ? Math.round(g.prot / protGoal * 100) : 0;
                    return (
                      <View key={g.label} style={[st.dayRow, i < arr.length - 1 && st.dayBorder]}>
                        <Text style={st.dayLabel}>{g.label}</Text>
                        <Text style={st.dayVals}>{fmtNum(g.prot)}g / {fmtNum(protGoal)}g</Text>
                        <Text style={[st.dayPct, { color: pct >= 80 ? colors.ok : colors.warn }]}>{pct}%</Text>
                      </View>
                    );
                  } else {
                    const barPct = g.daysCount > 0 ? Math.round(g.daysInGoalProt / g.daysCount * 100) : 0;
                    const barColor = barPct >= 60 ? colors.ok : barPct > 0 ? colors.warn : colors.textFaint;
                    return (
                      <View key={g.label} style={[st.groupRow, i < arr.length - 1 && st.dayBorder]}>
                        <View style={st.groupLabelCol}>
                          <Text style={st.groupLabel}>{g.label}</Text>
                          {g.sub ? <Text style={st.groupSub}>{g.sub}</Text> : null}
                        </View>
                        <View style={st.groupBarCol}>
                          <View style={st.groupBarTrack}>
                            <View style={[st.groupBarFill, { width: `${barPct}%`, backgroundColor: barColor }]} />
                          </View>
                        </View>
                        <Text style={[st.groupNum, { color: barColor }]}>{g.daysInGoalProt}<Text style={st.groupDenom}>/{g.daysCount}</Text></Text>
                      </View>
                    );
                  }
                })}
              </View>
            )}
          </Card>
        </>)}
        </>)}

        {subTab === 1 && (<ComposicionTab />)}

        <View style={{ height: 20 }} />
      </ScrollView>
    </View>
  );
}

function ComposicionTab() {
  const { user } = useAuth();
  const [reports, setReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fDate, setFDate] = useState('');
  const [fPeso, setFPeso] = useState('');
  const [fGrasa, setFGrasa] = useState('');
  const [fMusc, setFMusc] = useState('');
  const [fEsq, setFEsq] = useState('');
  const [fAgua, setFAgua] = useState('');
  const [fProt, setFProt] = useState('');

  useEffect(() => {
    if (!user) return;
    supabase
      .from('body_composition')
      .select('id, date, weight, fat_pct, muscle_kg, skeletal_kg, water_pct, protein_kg')
      .eq('user_id', user.id)
      .order('date', { ascending: false })
      .limit(10)
      .then(({ data }) => { if (data) setReports(data); setLoading(false); });
  }, [user]);

  const openNew = () => {
    const today = new Date();
    const offset = today.getTimezoneOffset();
    const local = new Date(today.getTime() - offset * 60 * 1000);
    setEditingId(null);
    setFDate(local.toISOString().split('T')[0]);
    setFPeso(''); setFGrasa(''); setFMusc(''); setFEsq(''); setFAgua(''); setFProt('');
    setShowForm(true);
  };

  const openEdit = (r: any) => {
    setEditingId(r.id);
    setFDate(r.date || '');
    setFPeso(String(r.weight ?? '')); setFGrasa(String(r.fat_pct ?? ''));
    setFMusc(String(r.muscle_kg ?? '')); setFEsq(String(r.skeletal_kg ?? ''));
    setFAgua(String(r.water_pct ?? '')); setFProt(String(r.protein_kg ?? ''));
    setShowForm(true);
  };

  const saveReport = async () => {
    if (!fDate.trim() || !fPeso.trim() || !user) return;
    const payload = {
      user_id: user.id, date: fDate,
      weight: parseFloat(fPeso.replace(',', '.')) || null,
      fat_pct: parseFloat(fGrasa.replace(',', '.')) || null,
      muscle_kg: parseFloat(fMusc.replace(',', '.')) || null,
      skeletal_kg: parseFloat(fEsq.replace(',', '.')) || null,
      water_pct: parseFloat(fAgua.replace(',', '.')) || null,
      protein_kg: parseFloat(fProt.replace(',', '.')) || null,
    };
    if (editingId) {
      await supabase.from('body_composition').update(payload).eq('id', editingId);
      setReports(prev => prev.map(r => r.id === editingId ? { ...r, ...payload } : r));
    } else {
      const { data } = await supabase.from('body_composition').insert(payload).select('id').single();
      if (data) setReports(prev => [{ ...payload, id: data.id }, ...prev].sort((a, b) => b.date.localeCompare(a.date)));
    }
    setShowForm(false);
  };

  if (loading) return <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} />;

  // ===== FORMULARIO =====
  if (showForm) {
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 16, paddingBottom: 120 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Pressable onPress={() => setShowForm(false)}><Text style={{ fontSize: 15, color: colors.brand, fontWeight: '600' }}>‹ Volver</Text></Pressable>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary }}>{editingId ? 'Editar medición' : 'Nueva medición'}</Text>
          {editingId ? <Pressable onPress={async () => { if (!user) return; await supabase.from('body_composition').delete().eq('id', editingId); setReports(prev => prev.filter(r => r.id !== editingId)); setShowForm(false); }}><Text style={{ fontSize: 13, color: colors.textMuted }}>Eliminar</Text></Pressable> : <View style={{ width: 60 }} />}
        </View>
        <View><Text style={ct.heroLabel}>FECHA</Text><TextInput style={ct.formInput} value={fDate} onChangeText={(v) => {
          // Auto-format: add dashes as user types (YYYY-MM-DD)
          const clean = v.replace(/[^0-9]/g, '');
          if (clean.length <= 4) setFDate(clean);
          else if (clean.length <= 6) setFDate(clean.slice(0, 4) + '-' + clean.slice(4));
          else setFDate(clean.slice(0, 4) + '-' + clean.slice(4, 6) + '-' + clean.slice(6, 8));
        }} placeholder={new Date().toISOString().split('T')[0]} placeholderTextColor={colors.textFaint} keyboardType="numeric" maxLength={10} /></View>
        <Text style={ct.heroLabel}>VALORES · kg</Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Peso</Text><TextInput style={ct.formInput} value={fPeso} onChangeText={setFPeso} keyboardType="decimal-pad" placeholder="73.5" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Grasa</Text><TextInput style={ct.formInput} value={fGrasa} onChangeText={setFGrasa} keyboardType="decimal-pad" placeholder="16.8" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Músculo</Text><TextInput style={ct.formInput} value={fMusc} onChangeText={setFMusc} keyboardType="decimal-pad" placeholder="52.8" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>M. esquelético</Text><TextInput style={ct.formInput} value={fEsq} onChangeText={setFEsq} keyboardType="decimal-pad" placeholder="3.8" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Proteína</Text><TextInput style={ct.formInput} value={fProt} onChangeText={setFProt} keyboardType="decimal-pad" placeholder="11.3" placeholderTextColor={colors.textFaint} /></View>
          <View style={{ flex: 1 }}><Text style={ct.miniLbl}>Agua</Text><TextInput style={ct.formInput} value={fAgua} onChangeText={setFAgua} keyboardType="decimal-pad" placeholder="41.5" placeholderTextColor={colors.textFaint} /></View>
        </View>
        <Pressable style={ct.primaryBtn} onPress={saveReport}><Text style={ct.primaryBtnText}>{editingId ? 'Guardar cambios' : 'Guardar medición'}</Text></Pressable>
      </ScrollView>
    );
  }

  const latest = reports[0];
  const prev = reports[1];

  const delta = (curr: number | null, prv: number | null): { arrow: string; text: string } => {
    if (!curr || !prv || prv === 0) return { arrow: '–', text: '' };
    const diff = curr - prv;
    const pct = Math.abs((diff / prv) * 100).toFixed(1);
    if (Math.abs(diff) < 0.05) return { arrow: '–', text: '' };
    return { arrow: diff < 0 ? '▼' : '▲', text: `${Math.abs(diff).toFixed(1)} kg · ${pct}%` };
  };

  const fatD = delta(latest?.fat_pct, prev?.fat_pct);
  const muscD = delta(latest?.muscle_kg, prev?.muscle_kg);

  return (
    <View style={{ gap: 14 }}>
      {/* Nueva medición CTA */}
      <View>
        <Pressable style={ct.primaryBtn} onPress={openNew}>
          <Text style={ct.primaryBtnIcon}>+</Text>
          <Text style={ct.primaryBtnText}>Nueva medición</Text>
        </Pressable>
        {latest && <Text style={ct.lastDate}>Última · {latest.date}</Text>}
      </View>

      {/* Grasa hero */}
      {latest && (
        <Card style={ct.heroCard}>
          <View style={ct.heroHeader}>
            <Text style={ct.heroLabel}>GRASA</Text>
            {fatD.text ? <Text style={ct.heroTrend}>{fatD.arrow} {fatD.text}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={ct.heroNum}>{latest.fat_pct ?? '—'}<Text style={ct.heroUnit}> kg</Text></Text>
            {reports.length >= 2 && (() => {
              const vals = reports.slice(0, 6).map(r => r.fat_pct ?? 0).reverse();
              const min = Math.min(...vals); const max = Math.max(...vals);
              const range = max - min || 1;
              const w = 120; const h = 36;
              const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (vals.length - 1)) * w},${h - ((v - min) / range) * h}`).join(' ');
              return <Svg width={w} height={h}><Path d={path} fill="none" stroke={colors.textPrimary} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
            })()}
          </View>
        </Card>
      )}

      {/* Músculo hero */}
      {latest && (
        <Card style={ct.heroCard}>
          <View style={ct.heroHeader}>
            <Text style={ct.heroLabel}>MÚSCULO</Text>
            {muscD.text ? <Text style={ct.heroTrend}>{muscD.arrow} {muscD.text}</Text> : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={ct.heroNum}>{latest.muscle_kg ?? '—'}<Text style={ct.heroUnit}> kg</Text></Text>
            {reports.length >= 2 && (() => {
              const vals = reports.slice(0, 6).map(r => r.muscle_kg ?? 0).reverse();
              const min = Math.min(...vals); const max = Math.max(...vals);
              const range = max - min || 1;
              const w = 120; const h = 36;
              const path = vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / (vals.length - 1)) * w},${h - ((v - min) / range) * h}`).join(' ');
              return <Svg width={w} height={h}><Path d={path} fill="none" stroke={colors.textPrimary} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>;
            })()}
          </View>
        </Card>
      )}

      {/* Resto: peso, esq, proteína, agua */}
      {latest && (
        <Card style={ct.stripCard}>
          <View style={ct.stripRow}>
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.weight ?? '—'}</Text><Text style={ct.stripLabel}>PESO kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.skeletal_kg ?? '—'}</Text><Text style={ct.stripLabel}>M. ESQ kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.protein_kg ?? '—'}</Text><Text style={ct.stripLabel}>PROTEÍNA kg</Text></View>
            <View style={ct.stripSep} />
            <View style={ct.stripItem}><Text style={ct.stripNum}>{latest.water_pct ?? '—'}</Text><Text style={ct.stripLabel}>AGUA kg</Text></View>
          </View>
        </Card>
      )}

      {/* Historial */}
      {reports.length > 0 && (
        <>
          <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textPrimary }}>Historial de mediciones</Text>
          <Card style={{ padding: 2, paddingHorizontal: 18 }}>
            <View style={ct.histHeader}>
              <Text style={[ct.histCol, { flex: 1 }]}>FECHA</Text>
              <Text style={ct.histCol}>PESO</Text>
              <Text style={ct.histCol}>GRASA</Text>
              <Text style={ct.histCol}>MÚSC</Text>
            </View>
            {reports.map((r, i) => (
              <Pressable key={r.id} onPress={() => openEdit(r)} style={[ct.histRow, i < reports.length - 1 && { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' }]}>
                <Text style={[ct.histDate, { flex: 1 }]}>{r.date}</Text>
                <Text style={ct.histVal}>{r.weight ?? '—'}</Text>
                <Text style={ct.histValSec}>{r.fat_pct ?? '—'}</Text>
                <Text style={ct.histValSec}>{r.muscle_kg ?? '—'}</Text>
                <Text style={{ width: 20, textAlign: 'right', fontSize: 14, color: colors.textFaint }}>›</Text>
              </Pressable>
            ))}
          </Card>
        </>
      )}

      {!latest && (
        <View style={{ alignItems: 'center', paddingVertical: 40 }}>
          <Text style={{ fontSize: 15, color: colors.textMuted }}>Sin mediciones aún</Text>
          <Text style={{ fontSize: 13, color: colors.textFaint, marginTop: 6 }}>Toca "Nueva medición" para registrar tu primera</Text>
        </View>
      )}
    </View>
  );
}

const ct = StyleSheet.create({
  primaryBtn: { height: 52, backgroundColor: colors.brand, borderRadius: 15, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 } },
  primaryBtnIcon: { fontSize: 21, fontWeight: '300', color: colors.white, lineHeight: 22 },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: colors.white },
  lastDate: { textAlign: 'center', fontSize: 12, color: colors.textMuted, marginTop: 9 },

  heroCard: { padding: 16, paddingHorizontal: 18 },
  heroHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  heroLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  heroTrend: { fontSize: 13, fontWeight: '700', color: colors.textMuted },
  heroNum: { fontSize: 34, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  heroUnit: { fontSize: 15, fontWeight: '400', color: colors.textMuted },

  stripCard: { padding: 15, paddingHorizontal: 10 },
  stripRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stripItem: { flex: 1, alignItems: 'center' },
  stripSep: { width: 1, height: 30, backgroundColor: 'rgba(255,255,255,0.06)' },
  stripNum: { fontSize: 18, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  stripLabel: { fontSize: 9, letterSpacing: 0.4, color: colors.textFaint, marginTop: 5, fontFamily: 'JetBrains Mono', fontWeight: '700' },

  histHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.08)' },
  histCol: { width: 54, textAlign: 'right', fontSize: 10, letterSpacing: 0.6, color: colors.textFaint },
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  histDate: { fontSize: 14, fontWeight: '500', color: colors.textPrimary },
  histVal: { width: 54, textAlign: 'right', fontSize: 13, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  histValSec: { width: 54, textAlign: 'right', fontSize: 13, color: colors.textSecondary, fontFamily: 'JetBrains Mono', fontWeight: '400' },

  // Form
  formInput: { backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, color: colors.textPrimary, fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700', padding: 14, height: 52 },
  miniLbl: { fontSize: 11, color: colors.textMuted, marginBottom: 5 },
});

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: space.md, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4 },
  cfgBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  cfgIcon: { width: 16, height: 16, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted },

  periodRow: { flexDirection: 'row', gap: 6 },
  periodPill: { flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 10, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border },
  periodActive: { borderColor: colors.brand },
  periodText: { fontSize: 12, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textMuted },
  periodTextActive: { color: colors.textPrimary },

  accHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, paddingHorizontal: 18 },
  accTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary },
  accSub: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, marginTop: 3, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase' },
  accNum: { fontSize: 22, color: colors.textPrimary, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  accDenom: { fontSize: 15, fontWeight: '400', color: colors.textFaint },
  accPct: { fontSize: 14, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  accBody: { paddingHorizontal: 18, paddingBottom: 4, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.06)' },

  dayRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  dayBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.05)' },
  dayLabel: { width: 64, fontSize: 14, fontWeight: '500', color: colors.textPrimary },
  dayVals: { flex: 1, fontSize: 12, color: colors.textMuted, fontFamily: 'JetBrains Mono', fontWeight: '400' },
  dayPct: { fontSize: 14, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  dayNoReg: { fontSize: 12, color: colors.textFaint, fontStyle: 'italic' },
  dayResultCol: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 130, justifyContent: 'flex-end' },
  dayBal: { fontSize: 14, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  dayWord: { fontSize: 12 },

  // Grouped rows (Mes/3M/6M)
  groupRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, gap: 10 },
  groupLabelCol: { width: 60 },
  groupLabel: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  groupSub: { fontSize: 10, color: colors.textFaint, marginTop: 2 },
  groupBarCol: { flex: 1 },
  groupBarTrack: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden' },
  groupBarFill: { height: '100%', borderRadius: 3 },
  groupNum: { fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700', minWidth: 40, textAlign: 'right' },
  groupDenom: { fontSize: 12, color: colors.textFaint, fontWeight: '400' },
});
