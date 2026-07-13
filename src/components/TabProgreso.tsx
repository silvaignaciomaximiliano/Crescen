import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  Modal, TextInput, Platform, ActivityIndicator, RefreshControl,
} from 'react-native';
import { Colors, Fonts } from '../../constants/colors';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useAuth } from '../hooks/useAuth';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAppStorage } from '../hooks/useAppStorage';
import { useFoodLog } from '../hooks/useFoodLog';
import { cycleToDateKey } from '../hooks/useFoodLog';

interface DayData {
  day:       string; // 'Lun', 'Mar', etc.
  date:      string; // '2026-06-08'
  kcalBurned: number;
  kcalIng:   number;
  prot:      number;
  recovery:  number;
  strain:    number;
  sleep:     number;
}

interface BodyReport {
  id:          string;
  date:        string;
  peso:        string;
  grasa:       string;
  musculo:     string;
  esqueletico: string;
  agua:        string;
  proteina:    string;
}

const DAY_NAMES = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];

function localDateKey(offsetDays = 0): string {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60 * 1000 - offsetDays * 86400 * 1000);
  return local.toISOString().split('T')[0];
}

function balColor(pct: number): string {
  if (pct <= 0) return Colors.t3;
  if (pct < 90)  return Colors.eat;
  if (pct <= 110) return Colors.metrics;
  return Colors.error;
}
function protColor(pct: number): string {
  if (pct <= 0) return Colors.t3;
  if (pct >= 80) return Colors.eat;
  if (pct >= 60) return Colors.burn;
  return Colors.error;
}

function delta(curr: string, prev: string | undefined, lowerIsBetter = false): { label: string; color: string } {
  if (!prev) return { label: '—', color: Colors.t3 };
  const c = parseFloat(curr), p = parseFloat(prev);
  if (isNaN(c) || isNaN(p) || p === 0) return { label: '—', color: Colors.t3 };
  const pct = ((c - p) / p * 100);
  if (Math.abs(pct) < 0.1) return { label: '→', color: Colors.t3 };
  const positive = lowerIsBetter ? pct < 0 : pct > 0;
  return {
    label: (pct < 0 ? '↓' : '↑') + Math.abs(pct).toFixed(1) + '%',
    color: positive ? Colors.eat : Colors.error,
  };
}

/**
 * Lee métricas históricas de wearable_daily_metrics (DB).
 * Si no hay datos suficientes, sincroniza desde la API de Whoop y persiste.
 */
async function fetchWearableHistory(
  userId: string,
  token: string | null,
  days = 7
): Promise<{ date: string; kcalBurned: number; recovery: number; strain: number; sleep: number }[]> {
  // 1. Leer de DB
  const today = new Date();
  const offset = today.getTimezoneOffset();
  const from = new Date(today.getTime() - offset * 60 * 1000 - (days - 1) * 86400 * 1000);
  const fromKey = from.toISOString().split('T')[0];

  const { data: dbData } = await supabase
    .from('wearable_daily_metrics')
    .select('metric_date, recovery_value, sleep_value, strain_value, calories_burned')
    .eq('user_id', userId)
    .gte('metric_date', fromKey)
    .order('metric_date', { ascending: true });

  // 2. Si hay datos en DB, usarlos
  if (dbData && dbData.length > 0) {
    const results = dbData.map(r => ({
      date: r.metric_date,
      kcalBurned: Math.round(r.calories_burned ?? 0),
      recovery: Math.round(r.recovery_value ?? 0),
      strain: Math.round((r.strain_value ?? 0) * 10) / 10,
      sleep: Math.round(r.sleep_value ?? 0),
    }));

    // 3. Sync en background si hay token (para actualizar datos del día)
    if (token) {
      syncWhoopHistoryToDB(userId, token, days).catch(() => {});
    }

    return results;
  }

  // 4. Si no hay datos en DB, fetch directo de API y persistir
  if (!token) return [];

  const results = await fetchAndPersistWhoopHistory(userId, token, days);
  return results;
}

async function fetchAndPersistWhoopHistory(
  userId: string,
  token: string,
  days: number
): Promise<{ date: string; kcalBurned: number; recovery: number; strain: number; sleep: number }[]> {
  const results: { date: string; kcalBurned: number; recovery: number; strain: number; sleep: number }[] = [];
  try {
    const PROXY_URL = `${SUPABASE_URL}/functions/v1/whoop-token`;
    const [cycleRes, recoveryRes, sleepRes] = await Promise.all([
      fetch(`${PROXY_URL}?action=api&path=${encodeURIComponent(`/cycle?limit=${days}`)}`, { headers: { 'x-whoop-token': token } }),
      fetch(`${PROXY_URL}?action=api&path=${encodeURIComponent(`/recovery?limit=${days}`)}`, { headers: { 'x-whoop-token': token } }),
      fetch(`${PROXY_URL}?action=api&path=${encodeURIComponent(`/activity/sleep?limit=${days}`)}`, { headers: { 'x-whoop-token': token } }),
    ]);

    const cycles     = (await cycleRes.json()).records    || [];
    const recoveries = (await recoveryRes.json()).records || [];
    const sleeps     = (await sleepRes.json()).records    || [];

    for (const cycle of cycles) {
      const dateKey = cycleToDateKey(cycle.start);
      const kcalBurned = cycle.score?.kilojoule ? Math.round(cycle.score.kilojoule / 4.184) : 0;
      const strain = Math.round((cycle.score?.strain ?? 0) * 10) / 10;
      const rec = recoveries.find((r: any) => r.cycle_id === cycle.id);
      const slp = sleeps.find((s: any) => s.cycle_id === cycle.id);
      const recovery = Math.round(rec?.score?.recovery_score ?? 0);
      const sleep = Math.round(slp?.score?.sleep_performance_percentage ?? 0);

      results.push({ date: dateKey, kcalBurned, recovery, strain, sleep });

      // Persistir cada día en wearable_daily_metrics
      await supabase.from('wearable_daily_metrics').upsert({
        user_id: userId,
        provider: 'whoop',
        metric_date: dateKey,
        recovery_value: recovery || null,
        recovery_source: recovery ? 'official' : null,
        recovery_available: recovery > 0,
        sleep_value: sleep || null,
        sleep_source: sleep ? 'official' : null,
        sleep_available: sleep > 0,
        strain_value: strain || null,
        strain_source: strain ? 'official' : null,
        strain_available: strain > 0,
        calories_burned: kcalBurned || null,
        calories_source: kcalBurned ? 'official' : null,
        calories_available: kcalBurned > 0,
        raw_payload: { cycle, recovery: rec, sleep: slp },
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id,provider,metric_date' });
    }
  } catch (e) { console.log('Whoop history sync error:', e); }
  return results;
}

async function syncWhoopHistoryToDB(userId: string, token: string, days: number) {
  await fetchAndPersistWhoopHistory(userId, token, days);
}

export default function TabProgreso() {
  const { getValidToken } = useWhoopAuth();
  const { user } = useAuth();
  const { getHistory }    = useFoodLog();

  const [weekData,   setWeekData]   = useState<DayData[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const { profile } = useAppStorage();
  const protGoal = Math.round(
    parseFloat(profile?.weight ?? '75') * parseFloat(profile?.protKg ?? '2')
  );
  const goal = profile?.goal ?? 'deficit';

  // Rangos de balance según objetivo (custom o defaults)
  const defaultMin = goal === 'super' ? 110 : goal === 'manten' ? 90 : 70;
  const defaultMax = goal === 'super' ? 130 : goal === 'manten' ? 110 : 90;
  const balMin = parseInt(profile?.balanceMin ?? String(defaultMin)) || defaultMin;
  const balMax = parseInt(profile?.balanceMax ?? String(defaultMax)) || defaultMax;

  const balanceInGoal = (pct: number): boolean => {
    return pct >= balMin && pct <= balMax;
  };

  // Color del balance según rango personalizado
  const balColorGoal = (pct: number): string => {
    if (pct <= 0) return Colors.t3;
    if (pct >= balMin && pct <= balMax) return Colors.eat; // en objetivo
    if (pct < balMin) return Colors.error; // por debajo del rango (déficit agresivo)
    return Colors.burn; // por encima del rango
  };

  const goalLabel = goal === 'deficit' ? 'DÉFICIT' : goal === 'super' ? 'SUPERÁVIT' : 'MANTENCIÓN';
  const goalRange = `${balMin}-${balMax}%`;

  const [expandBalance, setExpandBalance] = useState(false);
  const [expandProt,    setExpandProt]    = useState(false);
  const [showDeficitAlert, setShowDeficitAlert] = useState(false);

  // Balance nutricional con selector de rango
  const [balanceRange, setBalanceRange] = useState<7 | 30 | 90>(7);
  const [balanceData,  setBalanceData]  = useState<{ date: string; kcalIng: number; kcalBurned: number; prot: number }[]>([]);
  const [balanceLoading, setBalanceLoading] = useState(false);
  const [showInfoTooltip, setShowInfoTooltip] = useState(false);
  const [subTab, setSubTab] = useState<'nutricion' | 'cuerpo'>('nutricion');
  const [firstVisitDismissed, setFirstVisitDismissed] = useState(() => {
    if (Platform.OS === 'web') return localStorage.getItem('crescen_progreso_visited') === '1';
    return false;
  });

  const [reports,       setReports]       = useState<BodyReport[]>([]);

  // Cargar body_composition desde Supabase
  useEffect(() => {
    if (!user) return;
    supabase
      .from('body_composition')
      .select('id, date, weight, fat_pct, muscle_kg, skeletal_kg, water_pct, protein_kg')
      .eq('user_id', user.id)
      .order('date', { ascending: false })
      .then(({ data }) => {
        if (!data) return;
        setReports(data.map(r => ({
          id:          r.id,
          date:        r.date,
          peso:        String(r.weight    ?? ''),
          grasa:       String(r.fat_pct   ?? ''),
          musculo:     String(r.muscle_kg ?? ''),
          esqueletico: String(r.skeletal_kg ?? ''),
          agua:        String(r.water_pct ?? ''),
          proteina:    String(r.protein_kg ?? ''),
        })));
      });
  }, [user]);
  const [editingReport, setEditingReport] = useState<BodyReport | null>(null);
  const [modalVisible,  setModalVisible]  = useState(false);
  const [showHistory,   setShowHistory]   = useState(false);
  const [fDate,  setFDate]  = useState('');
  const [fPeso,  setFPeso]  = useState('');
  const [fGrasa, setFGrasa] = useState('');
  const [fMusc,  setFMusc]  = useState('');
  const [fEsq,   setFEsq]   = useState('');
  const [fAgua,  setFAgua]  = useState('');
  const [fProt,  setFProt]  = useState('');

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const token = await getValidToken();

      // Historial comidas (7 días)
      const foodHistory = await getHistory(7);

      // Historial wearable (lee de DB, sincroniza de API en background)
      const whoopHistory = user ? await fetchWearableHistory(user.id, token, 7) : [];

      // Combinar
      const combined: DayData[] = foodHistory.map((day, i) => {
        const whoop  = whoopHistory.find(w => w.date === day.date);
        const d      = new Date(day.date + 'T12:00:00');
        const isToday = day.date === localDateKey(0);
        const dayName = isToday ? 'Hoy' : DAY_NAMES[d.getDay()];
        const kcalIng = day.foods.reduce((s, f) => s + f.kcal, 0);
        const prot    = day.foods.reduce((s, f) => s + f.prot, 0);

        return {
          day:        dayName,
          date:       day.date,
          kcalBurned: whoop?.kcalBurned ?? 0,
          kcalIng,
          prot,
          recovery:   whoop?.recovery ?? 0,
          strain:     whoop?.strain   ?? 0,
          sleep:      whoop?.sleep    ?? 0,
        };
      });

      setWeekData(combined);
    } catch {}
    finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [getValidToken, getHistory]);

  useEffect(() => { loadData(); }, []);

  // Cargar balance nutricional por rango
  useEffect(() => {
    async function loadBalance() {
      setBalanceLoading(true);
      try {
        if (balanceRange === 7 && weekData.length > 0) {
          setBalanceData(weekData.map(d => ({ date: d.date, kcalIng: d.kcalIng, kcalBurned: d.kcalBurned, prot: d.prot })));
        } else {
          const history = await getHistory(balanceRange);
          const mapped = history.map(day => ({
            date: day.date,
            kcalIng: day.foods.reduce((s, f) => s + f.kcal, 0),
            kcalBurned: 0,
            prot: day.foods.reduce((s, f) => s + f.prot, 0),
          }));
          setBalanceData(mapped);
        }
      } catch (e) { console.error('[Balance] error:', e); }
      setBalanceLoading(false);
    }
    loadBalance();
  }, [balanceRange, weekData, getHistory]);

  // Promedios — basados en balanceData (varía según rango seleccionado)
  const daysWithData = weekData.filter(d => d.kcalBurned > 0);
  const balDaysWithBurn = balanceData.filter(d => d.kcalBurned > 0);
  const balDaysWithProt = balanceData.filter(d => d.prot > 0);
  const balDaysWithFood = balanceData.filter(d => d.kcalIng > 0);
  const balanceComplete = balDaysWithFood.length >= balanceRange;
  const daysMissing = balanceRange - balDaysWithFood.length;
  const avgBalPct  = balDaysWithBurn.length
    ? Math.round(balDaysWithBurn.reduce((s, d) => s + (d.kcalIng / d.kcalBurned * 100), 0) / balDaysWithBurn.length)
    : 0;
  const avgProtPct = balDaysWithProt.length
    ? Math.round(balDaysWithProt.reduce((s, d) => s + d.prot, 0) / balDaysWithProt.length / protGoal * 100)
    : 0;

  const bColor = balColorGoal(avgBalPct);
  const pColor = protColor(avgProtPct);
  const isAggressiveDeficit = avgBalPct > 0 && avgBalPct < balMin;

  const latest = reports[0];
  const prev   = reports[1];

  const openNew = () => {
    setEditingReport(null);
    setFDate(''); setFPeso(''); setFGrasa(''); setFMusc(''); setFEsq(''); setFAgua(''); setFProt('');
    setModalVisible(true);
  };
  const openEdit = (r: BodyReport) => {
    setEditingReport(r);
    setFDate(r.date); setFPeso(r.peso); setFGrasa(r.grasa);
    setFMusc(r.musculo); setFEsq(r.esqueletico); setFAgua(r.agua); setFProt(r.proteina);
    setModalVisible(true);
  };
  const saveReport = async () => {
    if (!fDate.trim() || !fPeso.trim() || !user) return;

    const payload = {
      user_id:     user.id,
      date:        fDate,
      weight:      parseFloat(fPeso.replace(',', '.'))  || null,
      fat_pct:     parseFloat(fGrasa.replace(',', '.')) || null,
      muscle_kg:   parseFloat(fMusc.replace(',', '.'))  || null,
      skeletal_kg: parseFloat(fEsq.replace(',', '.'))   || null,
      water_pct:   parseFloat(fAgua.replace(',', '.'))  || null,
      protein_kg:  parseFloat(fProt.replace(',', '.'))  || null,
    };

    if (editingReport) {
      const { data } = await supabase
        .from('body_composition')
        .update(payload)
        .eq('id', editingReport.id)
        .select('id')
        .single();
      if (data) {
        setReports(prev => prev.map(r => r.id === editingReport.id
          ? { ...r, date: fDate, peso: fPeso, grasa: fGrasa, musculo: fMusc, esqueletico: fEsq, agua: fAgua, proteina: fProt }
          : r
        ));
      }
    } else {
      const { data } = await supabase
        .from('body_composition')
        .insert(payload)
        .select('id')
        .single();
      if (data) {
        setReports(prev => [{
          id: data.id, date: fDate, peso: fPeso,
          grasa: fGrasa, musculo: fMusc, esqueletico: fEsq, agua: fAgua, proteina: fProt,
        }, ...prev]);
      }
    }
    setModalVisible(false);
  };

  const d = {
    peso:  delta(latest?.peso,        prev?.peso,        true),
    grasa: delta(latest?.grasa,       prev?.grasa,       true),
    musc:  delta(latest?.musculo,     prev?.musculo,     false),
    esq:   delta(latest?.esqueletico, prev?.esqueletico, false),
    agua:  delta(latest?.agua,        prev?.agua,        false),
    prot:  delta(latest?.proteina,    prev?.proteina,    false),
  };

  if (loading) {
    return (
      <View style={{ flex: 1, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={Colors.brand} size="large" />
        <Text style={{ color: Colors.t2, fontSize: 12, marginTop: 10 }}>Cargando progreso...</Text>
      </View>
    );
  }

  return (
    <View style={s.container}>
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => loadData(true)} tintColor={Colors.brand} />}
      >
        {/* Sub-nav */}
        <View style={{ flexDirection: 'row', marginBottom: 16, backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 12, overflow: 'hidden' }}>
          <TouchableOpacity
            style={{ flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: subTab === 'nutricion' ? Colors.brand : 'transparent' }}
            onPress={() => setSubTab('nutricion')}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: subTab === 'nutricion' ? '#fff' : Colors.t2 }}>Nutrición</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={{ flex: 1, paddingVertical: 10, alignItems: 'center', backgroundColor: subTab === 'cuerpo' ? Colors.brand : 'transparent' }}
            onPress={() => setSubTab('cuerpo')}
          >
            <Text style={{ fontSize: 13, fontWeight: '600', color: subTab === 'cuerpo' ? '#fff' : Colors.t2 }}>Composición</Text>
          </TouchableOpacity>
        </View>

        {subTab === 'nutricion' && (<>
        {/* — Balance calórico con selector de rango — */}
        <View style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', marginBottom: 10 }}>
            <TouchableOpacity onPress={() => setBalanceRange(balanceRange === 7 ? 30 : balanceRange === 30 ? 90 : 7)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ fontSize: 11, color: Colors.t2 }}>Últ. {balanceRange} días</Text>
              <Text style={{ fontSize: 9, color: Colors.t3 }}>↻</Text>
            </TouchableOpacity>
          </View>

          {/* Gauges */}
            <View style={s.row2}>
              <TouchableOpacity style={s.gauge} onPress={() => setExpandBalance(v => !v)} activeOpacity={0.7}>
                <Text style={s.gaugeLbl}>Balance Kcal</Text>
                <Text style={[s.gaugeVal, { color: bColor }]}>{avgBalPct > 0 ? `${avgBalPct}%` : '—'}</Text>
                {isAggressiveDeficit ? (
                  <TouchableOpacity onPress={() => setShowDeficitAlert(v => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                    <Text style={{ fontSize: 11, color: Colors.error }}>⚠</Text>
                    <Text style={{ fontSize: 9, fontWeight: '700', color: Colors.error, fontFamily: Fonts.mono }}>DÉFICIT AGRESIVO</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={[s.gaugeTag, { color: bColor }]}>
                    {avgBalPct === 0 ? 'SIN DATOS' : balanceInGoal(avgBalPct) ? 'EN OBJETIVO' : 'SOBRE OBJETIVO'}
                  </Text>
                )}
                {isAggressiveDeficit && showDeficitAlert && (
                  <View style={{ backgroundColor: Colors.error + '15', borderWidth: 1, borderColor: Colors.error + '40', borderRadius: 8, padding: 8, marginTop: 4 }}>
                    <Text style={{ fontSize: 10, color: Colors.error, textAlign: 'center', lineHeight: 14 }}>
                      Consumo bajo el mínimo ({balMin}%). Puede afectar tu recuperación.
                    </Text>
                  </View>
                )}
                {expandBalance && balanceData.length > 0 && (
                  <View style={s.dayList}>
                    {balanceData.filter(d => d.kcalIng > 0).slice(-14).map(d => {
                      const pct = d.kcalBurned > 0 ? Math.round(d.kcalIng / d.kcalBurned * 100) : (d.kcalIng > 0 ? 100 : 0);
                      const c = balColorGoal(pct);
                      const dateObj = new Date(d.date + 'T12:00:00');
                      const label = d.date === localDateKey(0) ? 'Hoy' : `${dateObj.getDate()}/${dateObj.getMonth() + 1}`;
                      return (
                        <View key={d.date} style={s.dayRow}>
                          <Text style={s.dayLabel}>{label}</Text>
                          <View style={s.miniBarTrack}>
                            <View style={[s.miniBarFill, { width: `${Math.min(pct, 130)}%`, backgroundColor: pct > 0 ? c : Colors.ibr }]} />
                          </View>
                          <Text style={[s.dayVal, { color: pct > 0 ? c : Colors.t3 }]}>
                            {pct > 0 ? `${pct}%` : '—'}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}
              </TouchableOpacity>

              <TouchableOpacity style={s.gauge} onPress={() => setExpandProt(v => !v)} activeOpacity={0.7}>
                <Text style={s.gaugeLbl}>Proteína</Text>
                <Text style={[s.gaugeVal, { color: pColor }]}>{avgProtPct > 0 ? `${avgProtPct}%` : '—'}</Text>
                <Text style={[s.gaugeTag, { color: pColor }]}>
                  {avgProtPct === 0 ? 'SIN DATOS' : avgProtPct >= 80 ? 'EN OBJETIVO' : avgProtPct >= 60 ? 'CERCA' : 'BAJO'}
                </Text>
                {expandProt && balanceData.length > 0 && (
                  <View style={s.dayList}>
                    {balanceData.filter(d => d.prot > 0).slice(-14).map(d => {
                      const pct = protGoal > 0 ? Math.round(d.prot / protGoal * 100) : 0;
                      const c = protColor(pct);
                      const dateObj = new Date(d.date + 'T12:00:00');
                      const label = d.date === localDateKey(0) ? 'Hoy' : `${dateObj.getDate()}/${dateObj.getMonth() + 1}`;
                      return (
                        <View key={d.date} style={s.dayRow}>
                          <Text style={s.dayLabel}>{label}</Text>
                          <View style={s.miniBarTrack}>
                            <View style={[s.miniBarFill, { width: `${Math.min(pct, 130)}%`, backgroundColor: d.prot > 0 ? c : Colors.ibr }]} />
                          </View>
                          <Text style={[s.dayVal, { color: d.prot > 0 ? c : Colors.t3 }]}>
                            {d.prot > 0 ? `${pct}%` : '—'}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}
              </TouchableOpacity>
            </View>

          {/* Resumen del período */}
          {balanceData.filter(d => d.kcalIng > 0).length > 0 && (() => {
            const daysWithFood = balanceData.filter(d => d.kcalIng > 0);
            const daysWithProt = balanceData.filter(d => d.prot > 0);
            const totalRegistered = daysWithFood.length;

            // Días en objetivo balance (según goal configurado)
            const daysBalOk = daysWithFood.filter(d => {
              if (d.kcalBurned <= 0) return false;
              const pct = Math.round(d.kcalIng / d.kcalBurned * 100);
              return balanceInGoal(pct);
            }).length;

            // Días en objetivo proteína (≥80%)
            const daysProtOk = daysWithProt.filter(d => {
              const pct = protGoal > 0 ? Math.round(d.prot / protGoal * 100) : 0;
              return pct >= 80;
            }).length;

            // Consistencia
            const daysWithBurn = daysWithFood.filter(d => d.kcalBurned > 0).length;
            const balConsistency = daysWithBurn > 0 ? Math.round(daysBalOk / daysWithBurn * 100) : 0;
            const protConsistency = daysWithProt.length > 0 ? Math.round(daysProtOk / daysWithProt.length * 100) : 0;

            return (
              <View style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 10, padding: 12, marginTop: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-around', alignItems: 'flex-start', marginBottom: 10 }}>
                  <View style={{ alignItems: 'center', flex: 1 }}>
                    <Text style={{ fontSize: 10, color: Colors.t2 }}>DÍAS REGISTRADOS</Text>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: Colors.t1, fontFamily: Fonts.mono }}>{totalRegistered}</Text>
                    <Text style={{ fontSize: 11, color: 'transparent' }}>.</Text>
                  </View>
                  <View style={{ alignItems: 'center', flex: 1 }}>
                    <Text style={{ fontSize: 10, color: Colors.t2 }}>PROT EN OBJETIVO</Text>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: protConsistency >= 70 ? Colors.eat : protConsistency >= 50 ? Colors.burn : Colors.error, fontFamily: Fonts.mono }}>
                      {daysProtOk}/{daysWithProt.length}
                    </Text>
                    <Text style={{ fontSize: 11, color: Colors.t2 }}>{protConsistency}% consistencia</Text>
                  </View>
                  {daysWithBurn > 0 && (
                    <View style={{ alignItems: 'center', flex: 1 }}>
                      <Text style={{ fontSize: 10, color: Colors.t2 }}>KCAL EN OBJETIVO</Text>
                      <Text style={{ fontSize: 18, fontWeight: '700', color: balConsistency >= 70 ? Colors.eat : balConsistency >= 50 ? Colors.burn : Colors.error, fontFamily: Fonts.mono }}>
                        {daysBalOk}/{daysWithBurn}
                      </Text>
                      <Text style={{ fontSize: 11, color: Colors.t2 }}>{balConsistency}% consistencia</Text>
                    </View>
                  )}
                </View>
                <TouchableOpacity
                  onPress={() => setShowInfoTooltip(v => !v)}
                  style={{ alignItems: 'center' }}
                >
                  <Text style={{ fontSize: 11, color: Colors.t3 }}>ⓘ ¿Qué significan estos números?</Text>
                </TouchableOpacity>
                {showInfoTooltip && (
                  <View style={{ backgroundColor: Colors.cb, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 10, padding: 12, marginTop: 8 }}>
                    <Text style={{ fontSize: 12, color: Colors.t2, lineHeight: 18 }}>
                      <Text style={{ fontWeight: '600', color: Colors.t1 }}>Proteína en objetivo:</Text> días donde consumiste ≥80% de tu objetivo diario.{'\n\n'}
                      <Text style={{ fontWeight: '600', color: Colors.t1 }}>Balance en objetivo:</Text> días donde tus calorías ingeridas estuvieron entre {goalRange} de las gastadas (objetivo: {goalLabel.toLowerCase()}).{'\n\n'}
                      <Text style={{ fontWeight: '600', color: Colors.t1 }}>Consistencia:</Text> % de días que cumpliste sobre el total registrado. Más alto = más cerca de tu objetivo.
                    </Text>
                  </View>
                )}
              </View>
            );
          })()}
        </View>

        {/* — Insights automáticos — */}
        {daysWithData.length >= 2 && (() => {
          const insights: string[] = [];
          // Streak en objetivo
          const inGoal = weekData.filter(d => {
            const pct = d.kcalBurned > 0 ? Math.round(d.kcalIng / d.kcalBurned * 100) : 0;
            return balanceInGoal(pct);
          }).length;
          if (inGoal >= 3) insights.push(`${inGoal} días en objetivo esta semana`);
          // Recovery trend
          const recDays = weekData.filter(d => d.recovery > 0);
          if (recDays.length >= 3) {
            const firstHalf = recDays.slice(0, Math.floor(recDays.length / 2));
            const secondHalf = recDays.slice(Math.floor(recDays.length / 2));
            const avgFirst = Math.round(firstHalf.reduce((s, d) => s + d.recovery, 0) / firstHalf.length);
            const avgSecond = Math.round(secondHalf.reduce((s, d) => s + d.recovery, 0) / secondHalf.length);
            const diff = avgSecond - avgFirst;
            if (Math.abs(diff) >= 5) {
              insights.push(`Recovery ${diff > 0 ? 'subió' : 'bajó'} ${Math.abs(diff)}% vs inicio de semana`);
            }
          }
          // Proteína consistencia
          const protDays = weekData.filter(d => d.prot > 0);
          const protHits = protDays.filter(d => Math.round(d.prot / protGoal * 100) >= 80).length;
          if (protHits >= 4) insights.push(`Proteína en objetivo ${protHits}/${protDays.length} días`);

          if (insights.length === 0) return null;
          return (
            <View style={s.insightsCard}>
              {insights.map((text, i) => (
                <View key={i} style={s.insightRow}>
                  <Text style={s.insightIcon}>💡</Text>
                  <Text style={s.insightText}>{text}</Text>
                </View>
              ))}
            </View>
          );
        })()}

        {/* — Últimos 7 días · Recuperación, Strain y Sleep — */}
        {daysWithData.length > 0 && (
          <View style={s.card}>
            <Text style={[s.lbl, { marginBottom: 8 }]}>ÚLTIMOS 7 DÍAS · RECUPERACIÓN, STRAIN Y SLEEP</Text>
            {!firstVisitDismissed && (
              <View style={{ backgroundColor: Colors.metrics + '15', borderWidth: 1, borderColor: Colors.metrics + '40', borderRadius: 8, padding: 10, marginBottom: 10 }}>
                <Text style={{ fontSize: 11, color: Colors.t2, lineHeight: 16 }}>
                  Estos datos vienen directo de tu Whoop — son tu historial real de recuperación, strain y sueño. El balance calórico se completará a medida que registres comidas.
                </Text>
                <TouchableOpacity onPress={() => { setFirstVisitDismissed(true); if (Platform.OS === 'web') localStorage.setItem('crescen_progreso_visited', '1'); }} style={{ marginTop: 6 }}>
                  <Text style={{ fontSize: 11, color: Colors.metrics }}>Entendido ✓</Text>
                </TouchableOpacity>
              </View>
            )}
            <View style={[s.whoopRow, { borderBottomWidth: 0, paddingVertical: 2, marginBottom: 2 }]}>
              <Text style={[s.whoopDay, { color: Colors.t3 }]}></Text>
              <View style={s.whoopMetrics}>
                <Text style={[s.whoopVal, s.whoopColRec, { color: Colors.t3, fontSize: 10 }]}>REC</Text>
                <Text style={[s.whoopSep, { color: 'transparent' }]}>·</Text>
                <Text style={[s.whoopVal, s.whoopColStr, { color: Colors.t3, fontSize: 10 }]}>STR</Text>
                <Text style={[s.whoopSep, { color: 'transparent' }]}>·</Text>
                <Text style={[s.whoopVal, s.whoopColSlp, { color: Colors.t3, fontSize: 10 }]}>SUE</Text>
              </View>
            </View>
            {weekData.filter(d => d.recovery > 0).map(d => (
              <View key={d.date} style={s.whoopRow}>
                <Text style={s.whoopDay}>{d.day}</Text>
                <View style={s.whoopMetrics}>
                  <Text style={[s.whoopVal, s.whoopColRec, { color: Colors.metrics }]}>{d.recovery}%</Text>
                  <Text style={s.whoopSep}>·</Text>
                  <Text style={[s.whoopVal, s.whoopColStr, { color: Colors.burn }]}>{d.strain}</Text>
                  <Text style={s.whoopSep}>·</Text>
                  <Text style={[s.whoopVal, s.whoopColSlp, { color: Colors.eat }]}>{d.sleep > 0 ? `${d.sleep}%` : '—'}</Text>
                </View>
              </View>
            ))}
          </View>
        )}

        </>)}

        {subTab === 'cuerpo' && (<>
        {/* — Composición corporal — */}
        <View style={s.card}>
          <Text style={s.lbl}>COMPOSICIÓN CORPORAL</Text>
          {latest ? (
            <>
              <Text style={s.dateHint}>Último · {latest.date}</Text>
              <View style={s.bodyTable}>
                <BodyRow label="Peso"       val={latest.peso}        unit="kg" delta={d.peso} />
                <BodyRow label="Grasa"      val={latest.grasa}       unit="kg" delta={d.grasa} />
                <BodyRow label="Músculo"    val={latest.musculo}     unit="kg" delta={d.musc} />
                <BodyRow label="Proteína"   val={latest.proteina}    unit="kg" delta={d.prot} />
                <BodyRow label="M. Esquel." val={latest.esqueletico} unit="kg" delta={d.esq} />
                <BodyRow label="Agua"       val={latest.agua}        unit="kg" delta={d.agua} last />
              </View>
              <View style={s.bodyActions}>
                <TouchableOpacity onPress={() => openEdit(latest)}>
                  <Text style={s.actionBtn}>✎ editar</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={openNew}>
                  <Text style={s.actionBtn}>+ nuevo</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <TouchableOpacity onPress={openNew} style={{ paddingVertical: 12, alignItems: 'center' }}>
              <Text style={[s.actionBtn, { fontSize: 14 }]}>+ Agregar primer informe InBody</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* — Historial (colapsable) — */}
        <TouchableOpacity style={s.card} onPress={() => setShowHistory(v => !v)} activeOpacity={0.7}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={s.lbl}>HISTORIAL INFORMES</Text>
            <Text style={{ fontSize: 11, color: Colors.t3 }}>{showHistory ? '▲' : '▼'} {reports.length}</Text>
          </View>
          {showHistory && reports.map((r, i) => (
            <View key={r.id} style={[s.histRow, i === reports.length - 1 && { borderBottomWidth: 0 }]}>
              <Text style={s.histDate}>{r.date}</Text>
              <Text style={s.histVal}>{r.peso}kg · {r.grasa}% grasa</Text>
              <TouchableOpacity onPress={() => openEdit(r)}>
                <Text style={s.actionBtn}>✎</Text>
              </TouchableOpacity>
            </View>
          ))}
        </TouchableOpacity>

        <View style={{ height: 24 }} />
        </>)}
      </ScrollView>

      {/* ===== MODAL INFORME ===== */}
      <Modal visible={modalVisible} animationType="slide" transparent>
        <View style={s.modalOverlay}>
          <View style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>{editingReport ? 'Editar informe' : 'Nuevo informe'}</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled">
              {/* Fecha con date picker nativo en web */}
              <View style={fi.wrap}>
                <Text style={fi.label}>Fecha</Text>
                {Platform.OS === 'web' ? (
                  <input
                    type="date"
                    value={fDate}
                    onChange={(e: any) => setFDate(e.target.value)}
                    style={{
                      backgroundColor: Colors.cb,
                      border: `1px solid ${Colors.ibr}`,
                      borderRadius: 10,
                      color: Colors.t1,
                      fontSize: 14,
                      padding: '12px 14px',
                      width: '100%',
                      outline: 'none',
                      fontFamily: 'inherit',
                      colorScheme: 'dark',
                      boxSizing: 'border-box',
                    } as any}
                  />
                ) : (
                  <TextInput
                    style={fi.input}
                    value={fDate}
                    onChangeText={setFDate}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={Colors.t3}
                    keyboardAppearance="dark"
                  />
                )}
              </View>
              <View style={[s.row2gap, { marginBottom: 4 }]}>
                <View style={{ flex: 1 }}><FormInput label="Peso (kg)"      value={fPeso}  onChange={setFPeso}  placeholder="75.3" keyboard="decimal-pad" /></View>
                <View style={{ flex: 1 }}><FormInput label="Grasa (kg)"     value={fGrasa} onChange={setFGrasa} placeholder="17.5" keyboard="decimal-pad" /></View>
              </View>
              <View style={[s.row2gap, { marginBottom: 4 }]}>
                <View style={{ flex: 1 }}><FormInput label="Músculo (kg)"    value={fMusc} onChange={setFMusc} placeholder="53.8" keyboard="decimal-pad" /></View>
                <View style={{ flex: 1 }}><FormInput label="Proteína (kg)"   value={fProt} onChange={setFProt} placeholder="12.4" keyboard="decimal-pad" /></View>
              </View>
              <View style={[s.row2gap, { marginBottom: 4 }]}>
                <View style={{ flex: 1 }}><FormInput label="M. Esquel. (kg)" value={fEsq}  onChange={setFEsq}  placeholder="32.7" keyboard="decimal-pad" /></View>
                <View style={{ flex: 1 }}><FormInput label="Agua (kg)"       value={fAgua} onChange={setFAgua} placeholder="42.3" keyboard="decimal-pad" /></View>
              </View>
              <TouchableOpacity style={s.primaryBtn} onPress={saveReport}>
                <Text style={s.primaryBtnText}>Guardar</Text>
              </TouchableOpacity>
              <View style={{ height: 20 }} />
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function BodyRow({ label, val, unit, delta, last }: {
  label: string; val: string; unit: string;
  delta?: { label: string; color: string }; last?: boolean;
}) {
  return (
    <View style={[br.row, last && { borderBottomWidth: 0 }]}>
      <Text style={br.label}>{label}</Text>
      <Text style={br.val}>{val}</Text>
      <Text style={br.unit}>{unit}</Text>
      {delta && <Text style={[br.delta, { color: delta.color }]}>{delta.label}</Text>}
    </View>
  );
}

function FormInput({ label, value, onChange, placeholder, keyboard }: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; keyboard?: any;
}) {
  return (
    <View style={fi.wrap}>
      <Text style={fi.label}>{label}</Text>
      {Platform.OS === 'web' ? (
        <input
          type="text"
          inputMode="decimal"
          value={value}
          onChange={(e: any) => onChange(e.target.value)}
          placeholder={placeholder}
          style={{
            backgroundColor: Colors.cb,
            border: `1px solid ${Colors.ibr}`,
            borderRadius: 10,
            color: Colors.t1,
            fontSize: 14,
            padding: '12px 14px',
            width: '100%',
            outline: 'none',
            fontFamily: 'inherit',
            colorScheme: 'dark',
            boxSizing: 'border-box',
          } as any}
        />
      ) : (
        <TextInput style={fi.input} value={value} onChangeText={onChange}
          placeholder={placeholder} placeholderTextColor={Colors.t3}
          keyboardType={keyboard || 'decimal-pad'} keyboardAppearance="dark" />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  scroll: { flex: 1 },
  content: { padding: 16, gap: 8 },
  row2: { flexDirection: 'row', gap: 8 },
  row2gap: { flexDirection: 'row', gap: 8 },
  gauge: { flex: 1, backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 14, padding: 12 },
  gaugeLbl: { fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.1, color: Colors.t2, fontFamily: Fonts.mono, marginBottom: 4 },
  gaugeVal: { fontSize: 36, fontWeight: '700', lineHeight: 40 },
  gaugeTag: { fontSize: 9, fontWeight: '700', fontFamily: Fonts.mono, marginTop: 4 },
  dayList: { marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.ibr },
  dayRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 4 },
  dayLabel: { fontSize: 12, color: Colors.t2, width: 30 },
  dayVal: { fontSize: 12, fontWeight: '600', width: 40, textAlign: 'right' },
  miniBarTrack: { flex: 1, height: 6, backgroundColor: Colors.cbr, borderRadius: 3, marginHorizontal: 8, overflow: 'hidden' },
  miniBarFill: { height: '100%', borderRadius: 3 },
  insightsCard: { backgroundColor: Colors.eat + '0D', borderWidth: 1, borderColor: Colors.eat + '26', borderRadius: 12, padding: 10, gap: 6 },
  insightRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  insightIcon: { fontSize: 14 },
  insightText: { fontSize: 12, color: Colors.eat, fontWeight: '500', flex: 1 },
  card: { backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 14, padding: 12 },
  lbl: { fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.1, color: Colors.t2, fontFamily: Fonts.mono, marginBottom: 2 },
  dateHint: { fontSize: 10, color: Colors.t2, marginBottom: 10 },
  whoopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  whoopDay: { fontSize: 12, color: Colors.t2, width: 36 },
  whoopMetrics: { flexDirection: 'row', alignItems: 'center' },
  whoopVal: { fontSize: 13, fontWeight: '600', textAlign: 'right' },
  whoopColRec: { width: 44 },
  whoopColStr: { width: 40 },
  whoopColSlp: { width: 40 },
  whoopSep: { fontSize: 11, color: Colors.t3, marginHorizontal: 4 },
  bodyTable: { gap: 0 },
  bodyActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 20, marginTop: 10, paddingTop: 8, borderTopWidth: 1, borderTopColor: Colors.ibr },
  actionBtn: { fontSize: 12, color: Colors.brand },
  histRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  histDate: { fontSize: 12, color: Colors.t2, width: 90 },
  histVal: { fontSize: 12, color: Colors.t1, flex: 1 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.7)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: Colors.cb, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, paddingBottom: 40, maxHeight: '85%' },
  modalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  modalTitle: { fontSize: 16, fontWeight: '600', color: Colors.t1 },
  modalClose: { fontSize: 18, color: Colors.t2 },
  primaryBtn: { backgroundColor: Colors.brand, borderRadius: 14, padding: 16, alignItems: 'center', marginTop: 8 },
  primaryBtnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
});

const br = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.ibr },
  label: { fontSize: 13, color: Colors.t2, flex: 1 },
  val: { fontSize: 20, fontWeight: '700', color: Colors.t1, textAlign: 'right' },
  unit: { fontSize: 10, color: Colors.t3, marginLeft: 3, width: 18 },
  delta: { fontSize: 12, fontWeight: '600', width: 50, textAlign: 'right' },
});

const fi = StyleSheet.create({
  wrap: { marginBottom: 10 },
  label: { fontSize: 10, textTransform: 'uppercase', letterSpacing: 0.1, color: Colors.t2, marginBottom: 4, fontFamily: Fonts.mono },
  input: { backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 10, color: Colors.t1, fontSize: 14, padding: 11 },
});
