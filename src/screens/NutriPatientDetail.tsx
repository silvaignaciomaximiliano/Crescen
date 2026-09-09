import React, { useState, useEffect, useRef } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, Keyboard } from 'react-native';
import { colors } from '../theme';
import { useNutriInvite, PatientDetail } from '../hooks/useNutriInvite';
import { RANGE_PRESETS_BY_GOAL } from '../domain/energyBalance/classifyEnergyBalance';
import { calculateDeviation, DeviationResult } from '../utils/deviationMetric';
import { supabase } from '../lib/supabaseClient';
import { addBreadcrumb, captureError } from '../lib/sentry';

function localDateKey() {
  const d = new Date();
  const offset = d.getTimezoneOffset();
  const local = new Date(d.getTime() - offset * 60000);
  return local.toISOString().split('T')[0];
}

interface NutriPatientDetailProps {
  patientId: string;
  onBack: () => void;
  onSaved?: () => void;
  isNew?: boolean;
}

type Goal = 'deficit' | 'manten' | 'super';
const GOAL_LABELS: Record<Goal, string> = { deficit: 'DÉFICIT', manten: 'MANTENCIÓN', super: 'SUPERÁVIT' };

export function NutriPatientDetail({ patientId, onBack, onSaved, isNew }: NutriPatientDetailProps) {
  const { fetchDetail, newControl, editControl, updatePatientRanges, updatePatientProtGoal } = useNutriInvite();
  const [detail, setDetail] = useState<PatientDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // DIAGNOSTIC: track render to identify hooks violation
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;
  useEffect(() => {
    addBreadcrumb({
      category: 'nutri-hooks',
      message: `NutriPatientDetail render #${renderCountRef.current}: patientId=${patientId}, loading=${loading}, error=${error}`,
      level: 'info',
    });
  });

  // Range state (form inputs — what the user is editing)
  const [rangeGoal, setRangeGoal] = useState<Goal>('deficit');
  const [rangeMin, setRangeMin] = useState('70');
  const [rangeMax, setRangeMax] = useState('90');
  const [caloricRef, setCaloricRef] = useState('');

  // Saved state (context block — what is currently saved in the DB, doesn't change during editing)
  const [savedGoal, setSavedGoal] = useState<Goal>('deficit');
  const [savedMin, setSavedMin] = useState('');
  const [savedMax, setSavedMax] = useState('');
  const [savedRef, setSavedRef] = useState('');
  const [savedDate, setSavedDate] = useState('');

  // Control form
  const [controlDate, setControlDate] = useState('');
  const [controlWeight, setControlWeight] = useState('');
  const [controlGoal, setControlGoal] = useState<Goal>('manten');
  const [protGoal, setProtGoal] = useState('');
  const [carbGoal, setCarbGoal] = useState('');
  const [fatGoal, setFatGoal] = useState('');
  const [protRangeMin, setProtRangeMin] = useState('90');
  const [protRangeMax, setProtRangeMax] = useState('100');
  const [carbRangeMin, setCarbRangeMin] = useState('90');
  const [carbRangeMax, setCarbRangeMax] = useState('100');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // History
  const [history, setHistory] = useState<any[]>([]);

  // Deviation metric
  const [deviation, setDeviation] = useState<DeviationResult | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const data = await fetchDetail(patientId, 7, true);
        setDetail(data);
        // Pre-fill control form
        setProtGoal(data.goals.protein_goal ? String(data.goals.protein_goal) : '');
        setCarbGoal(data.goals.carb_goal ? String(data.goals.carb_goal) : '');
        setFatGoal(data.goals.fat_goal ? String(data.goals.fat_goal) : '');
        setControlDate(isNew ? localDateKey() : (data.goals.control_date || localDateKey()));
        setControlWeight(data.profile.weight ? String(data.profile.weight) : '');
        setControlGoal((data.profile.goal as Goal) || 'deficit');
        if (data.periods) setHistory(data.periods);

        // Pre-fill range form from patient's current profile
        const profileGoal = (data.profile.goal as Goal) || 'deficit';
        setRangeGoal(profileGoal);
        const preset = RANGE_PRESETS_BY_GOAL[profileGoal];
        // Read actual ranges from patient's profile (via supabase)
        const { data: profData } = await supabase
          .from('profiles')
          .select('balance_min, balance_max, nutri_caloric_ref, prot_range_min, prot_range_max, carb_range_min, carb_range_max')
          .eq('id', patientId)
          .single();
        if (profData) {
          setRangeMin(profData.balance_min ? String(profData.balance_min) : String(preset.deficitMin));
          setRangeMax(profData.balance_max ? String(profData.balance_max) : String(preset.deficitMax));
          setCaloricRef(profData.nutri_caloric_ref ? String(profData.nutri_caloric_ref) : '');
          setProtRangeMin(profData.prot_range_min ? String(profData.prot_range_min) : '90');
          setProtRangeMax(profData.prot_range_max ? String(profData.prot_range_max) : '100');
          setCarbRangeMin(profData.carb_range_min ? String(profData.carb_range_min) : '90');
          setCarbRangeMax(profData.carb_range_max ? String(profData.carb_range_max) : '100');
          // Saved state for context block (immutable during editing)
          setSavedGoal(profileGoal);
          setSavedMin(profData.balance_min ? String(profData.balance_min) : String(preset.deficitMin));
          setSavedMax(profData.balance_max ? String(profData.balance_max) : String(preset.deficitMax));
          setSavedRef(profData.nutri_caloric_ref ? String(profData.nutri_caloric_ref) : '');
          setSavedDate(data.goals.control_date || '');
        } else {
          setRangeMin(String(preset.deficitMin));
          setRangeMax(String(preset.deficitMax));
          setSavedGoal(profileGoal);
          setSavedMin(String(preset.deficitMin));
          setSavedMax(String(preset.deficitMax));
          setSavedDate(data.goals.control_date || '');
        }

        // Load deviation metric from daily_energy_summaries
        const { data: summaries } = await supabase
          .from('daily_energy_summaries')
          .select('derived_date, caloric_target, kcal_burned')
          .eq('user_id', patientId)
          .eq('is_closed', true)
          .not('caloric_target', 'is', null)
          .order('derived_date', { ascending: true });
        if (summaries) {
          const result = calculateDeviation(summaries.map(s => ({
            derivedDate: s.derived_date,
            caloricTarget: s.caloric_target,
            kcalBurned: s.kcal_burned,
          })));
          setDeviation(result);
        }
      } catch (e: any) {
        captureError(e instanceof Error ? e : String(e), { level: 'warning', tags: { area: 'nutri_patient_detail', phase: 'load' } });
        setError(e.message || 'Error al cargar');
      }
      setLoading(false);
    }
    load();
  }, [patientId]);

  const handleGoalPreset = (g: Goal) => {
    setRangeGoal(g);
    const preset = RANGE_PRESETS_BY_GOAL[g];
    setRangeMin(String(preset.deficitMin));
    setRangeMax(String(preset.deficitMax));
  };

  // Detect date collision: existing control with the same control_date
  const collidingPeriod = isNew && controlDate
    ? history.find((h: any) => h.control_date === controlDate)
    : null;
  // When colliding, the save will edit the existing period instead of creating a new one
  const effectiveIsEdit = !isNew || !!collidingPeriod;

  const handleSaveControl = async () => {
    if (!controlDate) { setError('Fecha de control requerida'); return; }
    if (!controlWeight) { setError('Peso requerido'); return; }
    if (!protGoal) { setError('Proteína requerida'); return; }
    // Validate ranges
    const min = parseInt(rangeMin);
    const max = parseInt(rangeMax);
    if (isNaN(min) || isNaN(max) || min >= max) { setError('El rango mínimo debe ser menor que el máximo'); return; }
    if (min < 0 || max > 200) { setError('Los rangos deben estar entre 0 y 200'); return; }

    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const weight = parseFloat(controlWeight) || detail?.profile.weight || 0;

      // 1. Write ranges to patient's profile + close pending days (atomic, critical)
      // Runs for BOTH create and edit — ensures days closed with PREVIOUS config before applying new ranges
      await updatePatientRanges(patientId, {
        goal: controlGoal,
        balance_min: min,
        balance_max: max,
        caloric_ref: caloricRef ? parseInt(caloricRef) : null,
        caloric_ref_date: caloricRef ? controlDate : null,
      });

      // 2. Also write prot_goal + carb_goal + macro ranges to patient's profile
      if (protGoal) {
        await updatePatientProtGoal(patientId, parseInt(protGoal));
      }
      // Write macro ranges + carb_goal to patient's profile
      await supabase.from('profiles').update({
        carb_goal: carbGoal ? parseInt(carbGoal) : null,
        prot_range_min: parseInt(protRangeMin) || 90,
        prot_range_max: parseInt(protRangeMax) || 150,
        carb_range_min: parseInt(carbRangeMin) || 90,
        carb_range_max: parseInt(carbRangeMax) || 150,
        updated_at: new Date().toISOString(),
      }).eq('id', patientId);

      // 3. Create OR update control period record
      if (!effectiveIsEdit) {
        // CREATE: new historical snapshot
        await newControl(patientId, {
          control_date: controlDate,
          calorie_goal: caloricRef ? parseInt(caloricRef) : undefined,
          protein_goal: protGoal ? parseInt(protGoal) : undefined,
          carb_goal: carbGoal ? parseInt(carbGoal) : undefined,
          fat_goal: fatGoal ? parseInt(fatGoal) : undefined,
          weight: controlWeight || undefined,
          goal: controlGoal || undefined,
          balance_min: min,
          balance_max: max,
          prot_range_min: parseInt(protRangeMin) || 90,
          prot_range_max: parseInt(protRangeMax) || 150,
          carb_range_min: parseInt(carbRangeMin) || 90,
          carb_range_max: parseInt(carbRangeMax) || 150,
        });
      } else {
        // EDIT: update existing period (no new period created)
        const targetPeriod = collidingPeriod || history.find((h: any) => h.closed_at == null);
        if (targetPeriod) {
          await editControl(patientId, targetPeriod.id, {
            calorie_goal: caloricRef ? parseInt(caloricRef) : undefined,
            protein_goal: protGoal ? parseInt(protGoal) : undefined,
            carb_goal: carbGoal ? parseInt(carbGoal) : undefined,
            fat_goal: fatGoal ? parseInt(fatGoal) : undefined,
            control_date: controlDate,
            weight: controlWeight || undefined,
          });
        }
      }

      setSaved(true);
      setTimeout(() => { if (onSaved) onSaved(); else onBack(); }, 600);
    } catch (e: any) {
      captureError(e instanceof Error ? e : String(e), { level: 'error', tags: { area: 'nutri_patient_detail', phase: 'save' } });
      setError(e.message || 'Error al guardar');
    }
    setSaving(false);
  };

  if (loading) {
    return (
      <View style={[s.container, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.brand} size="large" />
      </View>
    );
  }

  if (error && !detail) {
    return (
      <View style={[s.container, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <Text style={s.errorText}>{error}</Text>
        <Pressable onPress={onBack} style={{ marginTop: 16 }}>
          <Text style={s.backText}>‹</Text>
        </Pressable>
      </View>
    );
  }

  const goalIdx = controlGoal === 'deficit' ? 0 : controlGoal === 'manten' ? 1 : 2;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView style={s.container} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" onScrollBeginDrag={() => Keyboard.dismiss()}>
      <Pressable onPress={onBack}>
        <Text style={s.backText}>‹ {detail?.profile.name || 'Paciente'}</Text>
      </Pressable>

      {/* ─── BLOQUE DE CONTEXTO ─── */}
      {history.length > 0 ? (
        <View style={{ marginBottom: 6 }}>
          <Text style={s.cardTitle}>RANGOS VIGENTES</Text>
          <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '800', fontSize: 22, color: colors.textPrimary, marginBottom: 2 }}>
            {GOAL_LABELS[savedGoal]} {savedMin}–{savedMax}%
          </Text>
          <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textMuted, marginBottom: 2 }}>
            {savedRef ? `Ref. ${savedRef} kcal · ` : ''}Control del {savedDate || history[0]?.control_date || '—'}
          </Text>
          <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textMuted }}>
            PERFIL  {detail?.profile.weight || '—'} kg · {detail?.profile.height || '—'} cm · {detail?.profile.age || '—'} años
          </Text>
          {deviation && deviation.dataPoints.length >= 3 && (
            <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: deviation.bias === 'balanced' ? colors.ok : colors.warn, marginTop: 4 }}>
              Desviación ref. vs gasto: {deviation.avgDeviationPct > 0 ? '+' : ''}{deviation.avgDeviationPct}% ({deviation.dataPoints.length} días)
            </Text>
          )}
        </View>
      ) : (
        <View style={{ marginBottom: 6 }}>
          <Text style={s.cardTitle}>SIN CONTROL PREVIO</Text>
          <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textMuted }}>
            {detail?.profile.weight || '—'} kg · {detail?.profile.height || '—'} cm · {detail?.profile.age || '—'} años
          </Text>
        </View>
      )}

      {/* ─── SEPARADOR ─── */}
      <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.08)', marginVertical: 14 }} />

      {/* ─── FORMULARIO ─── */}
      <Text style={[s.cardTitle, { marginBottom: 10 }]}>CONTROL NUTRICIONAL</Text>

      {/* Objetivo */}
      <Text style={s.inputLabel}>OBJETIVO</Text>
        <View style={s.segmentContainer}>
        {(['deficit', 'manten', 'super'] as Goal[]).map((g) => (
          <Pressable key={g} style={[s.segment, controlGoal === g && s.segmentActive]} onPress={() => { setControlGoal(g); handleGoalPreset(g); }}>
            <Text style={[s.segmentText, controlGoal === g && s.segmentTextActive]}>
              {g === 'deficit' ? 'Déficit' : g === 'manten' ? 'Mantención' : 'Superávit'}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Row 1: Mín + Máx + Ref */}
      <View style={[s.row, { marginTop: 12 }]}>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>MÍN %</Text><TextInput style={s.input} value={rangeMin} onChangeText={setRangeMin} placeholder="70" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>MÁX %</Text><TextInput style={s.input} value={rangeMax} onChangeText={setRangeMax} placeholder="90" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>REF. KCAL</Text><TextInput style={s.input} value={caloricRef} onChangeText={setCaloricRef} placeholder="—" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
      </View>

      {/* Row 2: Prot + Carb + Grasa */}
      <View style={[s.row, { marginTop: 10 }]}>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>PROT (G)</Text><TextInput style={s.input} value={protGoal} onChangeText={setProtGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>CARB (G)</Text><TextInput style={s.input} value={carbGoal} onChangeText={setCarbGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>GRASA (G)</Text><TextInput style={s.input} value={fatGoal} onChangeText={setFatGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
      </View>

      {/* g/kg derivada */}
      {protGoal && (parseFloat(controlWeight) || detail?.profile.weight) ? (
        <Text style={{ fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 13, color: colors.textFaint, marginTop: 4 }}>
          = {(parseInt(protGoal) / (parseFloat(controlWeight) || detail?.profile.weight || 1)).toFixed(1)} g/kg
        </Text>
      ) : null}

      {/* Row 2.5: Macro ranges */}
      <View style={[s.row, { marginTop: 10 }]}>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>PROT MÍN %</Text><TextInput style={s.input} value={protRangeMin} onChangeText={setProtRangeMin} placeholder="90" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>PROT MÁX %</Text><TextInput style={s.input} value={protRangeMax} onChangeText={setProtRangeMax} placeholder="100" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>CARB MÍN %</Text><TextInput style={s.input} value={carbRangeMin} onChangeText={setCarbRangeMin} placeholder="90" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>CARB MÁX %</Text><TextInput style={s.input} value={carbRangeMax} onChangeText={setCarbRangeMax} placeholder="100" placeholderTextColor={colors.textFaint} keyboardType="numeric" /></View>
      </View>

      {/* Row 3: Fecha + Peso */}
      <View style={[s.row, { marginTop: 10 }]}>
        <View style={{ flex: 1.5 }}><Text style={s.inputLabel}>FECHA</Text><TextInput style={s.input} value={controlDate} onChangeText={setControlDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.textFaint} /></View>
        <View style={{ flex: 1 }}><Text style={s.inputLabel}>PESO (KG)</Text><TextInput style={s.input} value={controlWeight} onChangeText={setControlWeight} placeholder="kg" placeholderTextColor={colors.textFaint} keyboardType="decimal-pad" /></View>
      </View>

      {error && <Text style={{ fontFamily: 'Inter', fontSize: 13, color: colors.brand, marginTop: 8 }}>{error}</Text>}

      {/* Date collision warning */}
      {collidingPeriod && (
        <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.warn, marginTop: 8 }}>
          Ya existe un control del {controlDate}. Al guardar se actualizará en lugar de crear uno nuevo.
        </Text>
      )}

      {/* CTA */}
      <Pressable style={[s.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSaveControl} disabled={saving}>
        <Text style={s.saveBtnText}>{saved ? '✓ Guardado' : (effectiveIsEdit ? 'Guardar cambios' : 'Guardar control')}</Text>
      </Pressable>

      <View style={{ height: 20 }} />
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: 16, paddingBottom: 30 },
  backText: { fontFamily: 'Inter', fontWeight: '500', fontSize: 13, color: colors.textMuted, marginBottom: 8 },
  errorText: { fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textMuted, textAlign: 'center' },

  cardTitle: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 11,
    color: colors.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 14,
  },

  // Form
  row: { flexDirection: 'row', gap: 10 },
  inputLabel: { fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 10, color: colors.textFaint, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 4, marginTop: 8 },
  input: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: 10,
    height: 42,
    paddingHorizontal: 12,
    fontFamily: 'JetBrains Mono',
    fontWeight: '500',
    fontSize: 15,
    color: colors.textPrimary,
  },

  // Segmented control
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 3,
    marginTop: 2,
  },
  segment: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  segmentActive: {
    backgroundColor: colors.brand,
  },
  segmentText: {
    fontFamily: 'Inter',
    fontWeight: '600',
    fontSize: 13,
    color: colors.textMuted,
  },
  segmentTextActive: {
    color: '#fff',
    fontWeight: '700',
  },

  // Save button
  saveBtn: {
    backgroundColor: colors.brand,
    borderRadius: 13,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
    shadowColor: '#E2231A',
    shadowOpacity: 0.30,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  saveBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },
});
