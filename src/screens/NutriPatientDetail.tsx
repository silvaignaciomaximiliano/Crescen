import React, { useState, useEffect } from 'react';
import { View, Text, Pressable, ScrollView, TextInput, StyleSheet, ActivityIndicator } from 'react-native';
import { colors } from '../theme';
import { useNutriInvite, PatientDetail } from '../hooks/useNutriInvite';

interface NutriPatientDetailProps {
  patientId: string;
  onBack: () => void;
  onSaved?: () => void;
}

type Goal = 'deficit' | 'manten' | 'super';
const GOAL_LABELS: Record<Goal, string> = { deficit: 'DÉFICIT', manten: 'MANTENCIÓN', super: 'SUPERÁVIT' };

export function NutriPatientDetail({ patientId, onBack, onSaved }: NutriPatientDetailProps) {
  const { fetchDetail, newControl, getControlHistory } = useNutriInvite();
  const [detail, setDetail] = useState<PatientDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Control form
  const [controlDate, setControlDate] = useState('');
  const [controlWeight, setControlWeight] = useState('');
  const [controlGoal, setControlGoal] = useState<Goal>('manten');
  const [calGoal, setCalGoal] = useState('');
  const [protGoal, setProtGoal] = useState('');
  const [carbGoal, setCarbGoal] = useState('');
  const [fatGoal, setFatGoal] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // History
  const [history, setHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    async function load() {
      try {
        const data = await fetchDetail(patientId, 7, true);
        setDetail(data);
        // Pre-fill with current goals
        setCalGoal(data.goals.calorie_goal ? String(data.goals.calorie_goal) : '');
        setProtGoal(data.goals.protein_goal ? String(data.goals.protein_goal) : '');
        setCarbGoal(data.goals.carb_goal ? String(data.goals.carb_goal) : '');
        setFatGoal(data.goals.fat_goal ? String(data.goals.fat_goal) : '');
        setControlDate('');
        setControlWeight(data.profile.weight ? String(data.profile.weight) : '');
        setControlGoal((data.profile.goal as Goal) || 'manten');
        if (data.periods) setHistory(data.periods);
      } catch (e: any) {
        setError(e.message || 'Error al cargar');
      }
      setLoading(false);
    }
    load();
  }, [patientId]);

  const handleSaveControl = async () => {
    if (!controlDate) { setError('Fecha de control requerida'); return; }
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await newControl(patientId, {
        control_date: controlDate,
        calorie_goal: calGoal ? parseInt(calGoal) : undefined,
        protein_goal: protGoal ? parseInt(protGoal) : undefined,
        carb_goal: carbGoal ? parseInt(carbGoal) : undefined,
        fat_goal: fatGoal ? parseInt(fatGoal) : undefined,
        weight: controlWeight || undefined,
        goal: controlGoal || undefined,
      });
      setSaved(true);
      // Navigate back to dashboard after brief confirmation
      setTimeout(() => { if (onSaved) onSaved(); else onBack(); }, 600);
    } catch (e: any) {
      setError(e.message || 'Error al guardar');
    }
    setSaving(false);
  };

  const loadHistory = async () => {
    if (showHistory) { setShowHistory(false); return; }
    if (history.length === 0) {
      try {
        const periods = await getControlHistory(patientId);
        setHistory(periods);
      } catch (e) {
        setError('Error al cargar historial');
        return;
      }
    }
    setShowHistory(true);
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
          <Text style={s.backText}>← Volver</Text>
        </Pressable>
      </View>
    );
  }

  const goalIdx = controlGoal === 'deficit' ? 0 : controlGoal === 'manten' ? 1 : 2;

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      <Pressable onPress={onBack}>
        <Text style={s.backText}>← Volver</Text>
      </Pressable>

      <Text style={s.name}>{detail?.profile.name || 'Paciente'}</Text>

      {/* ─── Card: Perfil (read-only recap) ─── */}
      <View style={s.card}>
        <Text style={s.cardTitle}>PERFIL</Text>
        <View style={s.profileGrid}>
          <View style={s.profileItem}>
            <Text style={s.profileLabel}>Peso</Text>
            <Text style={s.profileValue}>{detail?.profile.weight || '—'} kg</Text>
          </View>
          <View style={s.profileItem}>
            <Text style={s.profileLabel}>Altura</Text>
            <Text style={s.profileValue}>{detail?.profile.height || '—'} cm</Text>
          </View>
          <View style={s.profileItem}>
            <Text style={s.profileLabel}>Edad</Text>
            <Text style={s.profileValue}>{detail?.profile.age || '—'}</Text>
          </View>
          <View style={s.profileItem}>
            <Text style={s.profileLabel}>Objetivo</Text>
            <View style={s.goalPill}>
              <Text style={s.goalPillText}>{GOAL_LABELS[(detail?.profile.goal as Goal) || 'manten']}</Text>
            </View>
          </View>
        </View>
      </View>

      {/* ─── Card: Control Nutricional (form) ─── */}
      <View style={s.card}>
        <Text style={s.cardTitle}>CONTROL NUTRICIONAL</Text>

        {/* Row: Fecha + Peso */}
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Fecha de control</Text>
            <TextInput style={s.input} value={controlDate} onChangeText={setControlDate} placeholder="YYYY-MM-DD" placeholderTextColor={colors.textFaint} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Peso (kg)</Text>
            <TextInput style={s.input} value={controlWeight} onChangeText={setControlWeight} placeholder="kg" placeholderTextColor={colors.textFaint} keyboardType="decimal-pad" />
          </View>
        </View>

        {/* Objetivo: Segmented Control */}
        <Text style={[s.inputLabel, { marginTop: 14 }]}>Objetivo</Text>
        <View style={s.segmentContainer}>
          {(['deficit', 'manten', 'super'] as Goal[]).map((g, i) => (
            <Pressable
              key={g}
              style={[s.segment, controlGoal === g && s.segmentActive]}
              onPress={() => setControlGoal(g)}
            >
              <Text style={[s.segmentText, controlGoal === g && s.segmentTextActive]}>
                {g === 'deficit' ? '↓ Déficit' : g === 'manten' ? '→ Mantención' : '↑ Superávit'}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Row: Calorías + Proteína */}
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Calorías</Text>
            <TextInput style={s.input} value={calGoal} onChangeText={setCalGoal} placeholder="kcal" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Proteína</Text>
            <TextInput style={s.input} value={protGoal} onChangeText={setProtGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
          </View>
        </View>

        {/* Row: Carbohidratos + Grasas */}
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Carbohidratos</Text>
            <TextInput style={s.input} value={carbGoal} onChangeText={setCarbGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.inputLabel}>Grasas</Text>
            <TextInput style={s.input} value={fatGoal} onChangeText={setFatGoal} placeholder="g" placeholderTextColor={colors.textFaint} keyboardType="numeric" />
          </View>
        </View>

        {error && <Text style={{ fontFamily: 'Inter', fontSize: 12, color: colors.brand, marginTop: 8 }}>{error}</Text>}

        {/* CTA */}
        <Pressable style={[s.saveBtn, saving && { opacity: 0.6 }]} onPress={handleSaveControl} disabled={saving}>
          <Text style={s.saveBtnText}>{saved ? '✓ Guardado' : 'Guardar control'}</Text>
        </Pressable>
      </View>

      {/* Historial disclosure */}
      <Pressable style={{ alignItems: 'center', paddingVertical: 12 }} onPress={loadHistory}>
        <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.textMuted }}>
          {showHistory ? '▲ Historial' : '▼ Historial'}
        </Text>
      </Pressable>

      {showHistory && (
        <View style={s.card}>
          <Text style={s.cardTitle}>HISTORIAL DE CONTROLES</Text>
          {history.length === 0 ? (
            <Text style={{ fontSize: 13, color: colors.textFaint }}>Sin controles anteriores</Text>
          ) : (
            <>
              <View style={s.histRow}>
                <Text style={[s.histCell, { flex: 0.5, fontSize: 9, color: colors.textFaint }]}>#</Text>
                <Text style={[s.histCell, { flex: 2, fontSize: 9, color: colors.textFaint }]}>FECHA</Text>
                <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>PESO</Text>
                <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>KCAL</Text>
                <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>PROT</Text>
                <Text style={[s.histCell, { fontSize: 9, color: colors.textFaint }]}>ADHER.</Text>
              </View>
              {history.map((h, idx) => (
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
            </>
          )}
        </View>
      )}

      <View style={{ height: 40 }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: 20, paddingBottom: 40 },
  backText: { fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textMuted, marginBottom: 12 },
  name: { fontFamily: 'Inter', fontWeight: '800', fontSize: 22, color: colors.textPrimary, marginBottom: 16 },
  errorText: { fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textMuted, textAlign: 'center' },

  card: {
    backgroundColor: colors.bgCard,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    marginBottom: 14,
  },
  cardTitle: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 11,
    color: colors.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 14,
  },

  // Profile grid
  profileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  profileItem: { width: '45%' },
  profileLabel: { fontFamily: 'Inter', fontWeight: '400', fontSize: 14, color: colors.textMuted },
  profileValue: { fontFamily: 'JetBrains Mono', fontWeight: '600', fontSize: 20, color: colors.textPrimary, marginTop: 4 },

  // Goal pill
  goalPill: {
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
    marginTop: 4,
  },
  goalPillText: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 12,
    color: colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },

  // Form
  row: { flexDirection: 'row', gap: 10 },
  inputLabel: { fontFamily: 'Inter', fontWeight: '400', fontSize: 14, color: colors.textMuted, marginBottom: 6, marginTop: 12 },
  input: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
    borderRadius: 13,
    height: 50,
    paddingHorizontal: 14,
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
    borderRadius: 13,
    padding: 4,
    marginTop: 2,
  },
  segment: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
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
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 20,
    shadowColor: '#E2231A',
    shadowOpacity: 0.30,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  saveBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },

  // History
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  histCell: { flex: 1, fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 11, color: colors.textPrimary, textAlign: 'center' },
});
