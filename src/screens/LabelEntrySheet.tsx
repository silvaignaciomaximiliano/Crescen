/**
 * LabelEntrySheet — Form to enter nutrition data from a real product label.
 * Validates coherence (kcal vs macros) and plausible ranges.
 * Saves as a structured user_food with origen='label'.
 */
import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, ScrollView, Pressable, StyleSheet, Modal, KeyboardAvoidingView, Platform, Animated, PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '../theme';
import { validatePlausibleRanges } from '../utils/validateNutrition';
import { useKeyboardHeight } from '../hooks/useKeyboardHeight';
import { addBreadcrumb } from '../lib/sentry';

export interface LabelEntryData {
  tipo: string;
  subtipo: string;
  preparacion: string;
  marca: string | null;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  /** Pre-filled from AI estimate (editable) */
  prefill: LabelEntryData;
  /** Called with final validated values per 100g + grams consumed */
  onSave: (data: {
    tipo: string;
    subtipo: string;
    preparacion: string;
    marca: string | null;
    kcal100: number;
    prot100: number;
    carb100: number;
    fat100: number;
    porcion_default_g: number;
    /** Tamaño de UNA porción SOLO cuando el usuario lo definió (base 'perPorcion').
     *  En base 'per100' es null: ahí porcion_default_g vale 100 como fallback de conversión,
     *  NO una porción real → pasarlo a HOY inventaría porciones que nadie eligió. */
    porcion_size_g_user: number | null;
    gramos: number;
    gtin?: string;
    /** Whether to persist this food to "mis alimentos" (default true). */
    saveToMyFoods: boolean;
    /** Measurement unit chosen by the user (g default, ml for drinkable liquids). */
    unit: 'g' | 'ml';
  }) => void;
  /** Optional GTIN to persist with the food (from barcode scan) */
  gtin?: string;
  /** Optional brand prefill (from OFF) */
  brandPrefill?: string;
  /** Nutrition base: changes labels from "por 100g" to "por 100ml" */
  nutritionBase?: '100g' | '100ml';
  /** Offline message to display as banner */
  offlineMessage?: string;
  /** Optional title override (default: "Datos de la etiqueta") */
  title?: string;
  /** Optional search function for autocomplete suggestions */
  onSearch?: (query: string) => { subtipo: string; marca: string | null; preparacion: string; kcal100: number; prot100: number; carb100: number; fat100: number; porcion_default_g: number }[];
}

type Base = 'per100' | 'perPorcion';

export function LabelEntrySheet({ visible, onClose, prefill, onSave, gtin, brandPrefill, nutritionBase, offlineMessage, title, onSearch }: Props) {
  const insets = useSafeAreaInsets();
  // Android keyboard avoidance: inside an RN Modal, adjustResize doesn't apply and the
  // KeyboardAvoidingView (behavior undefined on Android) does nothing. Add a spacer of
  // keyboard height at the end of the ScrollView — Android only. iOS keeps its existing
  // KAV 'padding' behavior untouched (this spacer is 0 there). Same pattern as RegistrarSheet.
  const kbHeight = useKeyboardHeight();

  // ─── Breadcrumb on open (trace last modal before a freeze) ──────────────────
  useEffect(() => {
    if (visible) addBreadcrumb({ category: 'ui.modal', message: `open modal: LabelEntrySheet${title ? ` (${title})` : ''}`, level: 'info' });
  }, [visible, title]);

  // ─── Swipe-to-dismiss on handle ─────────────────────────────────────────────
  // Pattern shared with RegistrarSheet. If a third sheet needs this, extract to
  // a shared hook (useSwipeToDismiss) instead of copying a third time.
  const sheetTranslateY = useRef(new Animated.Value(0)).current;
  const DISMISS_THRESHOLD = 80;
  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => g.dy > 5,
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) sheetTranslateY.setValue(g.dy);
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > DISMISS_THRESHOLD) {
          Animated.timing(sheetTranslateY, {
            toValue: 600, duration: 200, useNativeDriver: true,
          }).start(() => { sheetTranslateY.setValue(0); onClose(); });
        } else {
          Animated.spring(sheetTranslateY, {
            toValue: 0, useNativeDriver: true, tension: 80, friction: 10,
          }).start();
        }
      },
    })
  ).current;

  // Editable meta fields (pre-filled from AI or OFF)
  const [tipo] = useState(prefill.tipo);
  const [subtipo, setSubtipo] = useState(prefill.subtipo);
  const [preparacion, setPreparacion] = useState(prefill.preparacion);
  const [marca, setMarca] = useState(brandPrefill || prefill.marca || '');

  // Base selector — always starts on "per100" (per-100 unit). The per-100 vs
  // per-porción choice is independent of the g/ml unit (that lives in `unit`).
  const [base, setBase] = useState<Base>('per100');
  const [porcionSize, setPorcionSize] = useState('');

  // Nutrition values (as entered by user — empty until they type)
  const [kcal, setKcal] = useState('');
  const [prot, setProt] = useState('');
  const [carb, setCarb] = useState('');
  const [fat, setFat] = useState('');

  // How much they ate
  const [gramos, setGramos] = useState('100');

  // Measurement unit: g default. Prefilled to 'ml' when the source (OFF via
  // nutritionBase) already told us it's a per-100ml product — don't make the user
  // re-state what we know. User can still override with the toggle.
  const [unit, setUnit] = useState<'g' | 'ml'>(nutritionBase === '100ml' ? 'ml' : 'g');

  // Validation
  const [warning, setWarning] = useState<string | null>(null);
  const [forceAllowed, setForceAllowed] = useState(false);

  // Save to "mis alimentos"? Default ON. Off for one-offs (restaurant dish, etc.).
  const [saveToMyFoods, setSaveToMyFoods] = useState(true);

  const handleSave = useCallback(() => {
    const kcalNum = parseFloat(kcal) || 0;
    const protNum = parseFloat(prot) || 0;
    const carbNum = parseFloat(carb) || 0;
    const fatNum = parseFloat(fat) || 0;
    const gramosNum = parseInt(gramos) || 100;

    // Convert to per-100g if entered per portion
    let kcal100: number, prot100: number, carb100: number, fat100: number;
    let porcionG = 100;

    if (base === 'perPorcion') {
      porcionG = parseInt(porcionSize) || 100;
      const factor = 100 / porcionG;
      kcal100 = Math.round(kcalNum * factor);
      prot100 = Math.round(protNum * factor * 10) / 10;
      carb100 = Math.round(carbNum * factor * 10) / 10;
      fat100 = Math.round(fatNum * factor * 10) / 10;
    } else {
      kcal100 = kcalNum;
      prot100 = protNum;
      carb100 = carbNum;
      fat100 = fatNum;
    }

    // Validate plausible ranges
    const rangeErr = validatePlausibleRanges(kcal100, prot100, carb100, fat100);
    if (rangeErr && !forceAllowed) {
      setWarning(rangeErr);
      return;
    }

    onSave({
      tipo,
      subtipo: subtipo.trim(),
      preparacion: preparacion.trim() || 'Estándar',
      marca: marca.trim() || null,
      kcal100,
      prot100,
      carb100,
      fat100,
      porcion_default_g: porcionG,
      // Solo un tamaño de porción REAL (base 'perPorcion') va a HOY. En 'per100', porcionG es
      // el fallback de conversión (100) → null para no inventar porciones.
      porcion_size_g_user: base === 'perPorcion' ? porcionG : null,
      gramos: gramosNum,
      gtin: gtin || undefined,
      saveToMyFoods,
      unit,
    });
  }, [kcal, prot, carb, fat, gramos, base, porcionSize, tipo, subtipo, preparacion, marca, forceAllowed, onSave, gtin, saveToMyFoods, unit]);

  return (
    <Modal visible={visible} animationType="slide" transparent>
      <KeyboardAvoidingView style={s.overlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Scrim — tap outside closes. Same behavior as "Cancelar" and swipe:
            calls onClose directly (no confirmation, no reset — parent re-inits
            prefill state on next open). Sits BEHIND the sheet in render order,
            so it never covers the inputs or intercepts their taps. */}
        <Pressable style={s.scrim} onPress={onClose} />
        <Animated.View style={[s.sheet, Platform.OS === 'android' && { paddingBottom: insets.bottom }, { transform: [{ translateY: sheetTranslateY }] }]}>
          {/* Handle — swipe-to-dismiss zone (does NOT conflict with ScrollView below) */}
          <View style={s.handleZone} {...panResponder.panHandlers}>
            <View style={s.handle} />
          </View>
          {/* Header */}
          <View style={s.header}>
            <Pressable onPress={onClose}><Text style={s.cancel}>Cancelar</Text></Pressable>
            <Text style={s.title}>{title || 'Datos de la etiqueta'}</Text>
            <View style={{ width: 60 }} />
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            {/* Offline banner */}
            {offlineMessage && (
              <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 10, padding: 12, marginBottom: 14 }}>
                <Text style={{ fontSize: 12, color: colors.warn, fontFamily: 'Inter' }}>{offlineMessage}</Text>
              </View>
            )}
            {/* Meta fields */}
            <Text style={s.label}>PRODUCTO</Text>
            <TextInput style={s.input} value={subtipo} onChangeText={setSubtipo} placeholder="Nombre del producto" placeholderTextColor={colors.textFaint} />
            {/* Autocomplete suggestions */}
            {onSearch && subtipo.length >= 2 && (() => {
              const suggestions = onSearch(subtipo);
              if (suggestions.length === 0) return null;
              return (
                <View style={{ marginTop: 4, borderWidth: 1, borderColor: colors.border, borderRadius: 10, overflow: 'hidden' }}>
                  {suggestions.slice(0, 3).map((sg, idx) => (
                    <Pressable
                      key={`${sg.subtipo}-${sg.marca}-${idx}`}
                      style={{ paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: idx < Math.min(suggestions.length, 3) - 1 ? 1 : 0, borderBottomColor: colors.border }}
                      onPress={() => {
                        setSubtipo(sg.subtipo);
                        setMarca(sg.marca || '');
                        setPreparacion(sg.preparacion || 'Estándar');
                        setKcal(String(sg.kcal100));
                        setProt(String(sg.prot100));
                        setCarb(String(sg.carb100));
                        setFat(String(sg.fat100));
                        setPorcionSize(String(sg.porcion_default_g));
                      }}
                    >
                      <Text style={{ fontSize: 13, color: colors.textPrimary, fontFamily: 'Inter' }}>{sg.subtipo}{sg.marca ? ` (${sg.marca})` : ''}</Text>
                      {/* Base unit (100g/100ml) omitted on purpose: this suggestion is
                          another saved food whose own unit isn't known in this map —
                          showing "/ 100g" could be false for a food stored in ml.
                          "g prot" is always correct (protein is grams regardless). */}
                      <Text style={{ fontSize: 11, color: colors.textFaint, fontFamily: 'Inter', marginTop: 2 }}>{sg.kcal100} kcal · {sg.prot100}g prot</Text>
                    </Pressable>
                  ))}
                </View>
              );
            })()}
            <TextInput style={[s.input, { marginTop: 8 }]} value={marca} onChangeText={setMarca} placeholder="Marca (opcional)" placeholderTextColor={colors.textFaint} />
            <Text style={[s.sublabel, { marginTop: 12 }]}>PREPARACIÓN</Text>
            <TextInput style={s.input} value={preparacion} onChangeText={setPreparacion} placeholder="Estándar" placeholderTextColor={colors.textFaint} />

            {/* Base selector. The g/ml unit toggle lives on the SAME ROW as this
                label (not down by "¿cuánto comiste?") because the user fills the form
                top-down: the unit must be chosen BEFORE it affects "Por 100{unit}" and
                the macros below. The unit applies to the WHOLE form (base, serving size
                AND "¿cuánto comiste?") — the reactive suffixes on those fields make that
                scope visible when the toggle changes. Label flexShrink:1 / toggle
                flexShrink:0 so at 280dp the label wraps before the toggle clips. */}
            <View style={s.baseHeaderRow}>
              <Text style={[s.label, { marginTop: 0, marginBottom: 0, flexShrink: 1 }]}>BASE DE LOS VALORES</Text>
              <View style={[s.unitToggle, { flexShrink: 0 }]}>
                <Pressable style={[s.unitOpt, unit === 'g' && s.unitOptActive]} onPress={() => setUnit('g')}>
                  <Text style={[s.unitOptText, unit === 'g' && s.unitOptTextActive]}>g</Text>
                </Pressable>
                <Pressable style={[s.unitOpt, unit === 'ml' && s.unitOptActive]} onPress={() => setUnit('ml')}>
                  <Text style={[s.unitOptText, unit === 'ml' && s.unitOptTextActive]}>ml</Text>
                </Pressable>
              </View>
            </View>
            <View style={[s.segmented, { marginTop: 8 }]}>
              <Pressable style={[s.seg, base === 'per100' && s.segActive]} onPress={() => setBase('per100')}>
                {/* Reads the reactive `unit` state (single source of truth), not the
                    static nutritionBase prop — so this label stays coherent with the
                    g/ml toggle below. `unit` is prefilled from nutritionBase on open. */}
                <Text style={[s.segText, base === 'per100' && s.segTextActive]}>Por 100{unit}</Text>
              </Pressable>
              <Pressable style={[s.seg, base === 'perPorcion' && s.segActive]} onPress={() => setBase('perPorcion')}>
                <Text style={[s.segText, base === 'perPorcion' && s.segTextActive]}>Por porción</Text>
              </Pressable>
            </View>

            {base === 'perPorcion' && (
              <View style={{ marginTop: 10 }}>
                <Text style={s.sublabel}>Tamaño de la porción ({unit})</Text>
                <TextInput style={s.input} value={porcionSize} onChangeText={setPorcionSize} keyboardType="numeric" placeholder="ej. 170" placeholderTextColor={colors.textFaint} />
              </View>
            )}

            {/* Nutrition inputs.
                NOTE: protein / carbs / fat are ALWAYS in grams, even for liquids.
                A drinkable yogurt has "5 g protein per 100 ml" — the macro is grams,
                only the serving base (100 ml) is ml. Do NOT switch these macro units
                to 'ml' with the g/ml toggle; that would be nutritionally wrong.
                The g/ml unit applies to the serving size, not to the macronutrients. */}
            <Text style={[s.label, { marginTop: 20 }]}>VALORES NUTRICIONALES</Text>
            <View style={s.macroGrid}>
              <View style={s.macroInput}>
                <Text style={s.macroLabel}>Calorías</Text>
                <TextInput style={s.macroField} value={kcal} onChangeText={setKcal} keyboardType="numeric" placeholder="—" placeholderTextColor={colors.textFaint} />
                <Text style={s.macroUnit}>kcal</Text>
              </View>
              <View style={s.macroInput}>
                <Text style={s.macroLabel}>Proteína</Text>
                <TextInput style={s.macroField} value={prot} onChangeText={setProt} keyboardType="decimal-pad" placeholder="—" placeholderTextColor={colors.textFaint} />
                <Text style={s.macroUnit}>g</Text>
              </View>
              <View style={s.macroInput}>
                <Text style={s.macroLabel}>Carbohidratos</Text>
                <TextInput style={s.macroField} value={carb} onChangeText={setCarb} keyboardType="decimal-pad" placeholder="—" placeholderTextColor={colors.textFaint} />
                <Text style={s.macroUnit}>g</Text>
              </View>
              <View style={s.macroInput}>
                <Text style={s.macroLabel}>Grasas</Text>
                <TextInput style={s.macroField} value={fat} onChangeText={setFat} keyboardType="decimal-pad" placeholder="—" placeholderTextColor={colors.textFaint} />
                <Text style={s.macroUnit}>g</Text>
              </View>
            </View>

            {/* How much consumed. The g/ml toggle moved UP to the "BASE DE LOS VALORES"
                row (chosen before it matters). Here the unit shows as a reactive suffix
                so the field still reads clearly ("100 ml") and the changing suffix makes
                the toggle's scope visible. */}
            <Text style={[s.label, { marginTop: 20 }]}>¿CUÁNTO COMISTE?</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <TextInput style={[s.input, { flex: 1 }]} value={gramos} onChangeText={setGramos} keyboardType="numeric" placeholder="100" placeholderTextColor={colors.textFaint} />
              <Text style={s.qtySuffix}>{unit}</Text>
            </View>

            {/* Warning */}
            {warning && (
              <View style={s.warningBox}>
                <Text style={s.warningText}>{warning}</Text>
                <Pressable onPress={() => { setForceAllowed(true); setWarning(null); }}>
                  <Text style={s.warningAction}>Guardar de todas formas</Text>
                </Pressable>
              </View>
            )}

            {/* Save to "mis alimentos" toggle — default ON, tap to opt out */}
            <Pressable style={s.saveMyFoodsRow} onPress={() => setSaveToMyFoods(v => !v)}>
              <View style={[s.checkbox, saveToMyFoods && s.checkboxOn]}>
                {saveToMyFoods && <Text style={s.checkboxTick}>✓</Text>}
              </View>
              <Text style={s.saveMyFoodsLabel}>Guardar en mis alimentos</Text>
            </Pressable>

            {/* Save button */}
            <Pressable style={s.saveBtn} onPress={handleSave}>
              <Text style={s.saveBtnText}>Guardar</Text>
            </Pressable>

            {/* Android keyboard spacer (0 on iOS — iOS uses the KAV 'padding' above).
                Lets the focused field scroll above the keyboard inside the Modal. */}
            <View style={{ height: Platform.OS === 'android' ? Math.max(40, kbHeight) : 40 }} />
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { backgroundColor: colors.bgCard, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '92%', flex: 1 },
  handleZone: { width: '100%', height: 28, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.18)' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  cancel: { fontSize: 14, color: colors.brand, fontFamily: 'Inter', fontWeight: '600' },
  title: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' },
  content: { padding: 20 },
  label: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, marginBottom: 8 },
  sublabel: { fontSize: 12, color: colors.textMuted, fontFamily: 'Inter', marginBottom: 6 },
  input: { backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 13, height: 48, paddingHorizontal: 14, color: colors.textPrimary, fontSize: 15, fontFamily: 'Inter' },
  segmented: { flexDirection: 'row', backgroundColor: colors.bgScreen, borderRadius: 13, padding: 4, borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)' },
  seg: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 10 },
  segActive: { backgroundColor: colors.brand },
  segText: { fontSize: 13, fontWeight: '600', color: colors.textMuted, fontFamily: 'Inter' },
  segTextActive: { color: '#fff' },
  macroGrid: { gap: 10 },
  macroInput: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  macroLabel: { width: 100, fontSize: 13, color: colors.textSecondary, fontFamily: 'Inter' },
  macroField: { flex: 1, backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 13, height: 46, paddingHorizontal: 14, color: colors.textPrimary, fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700', textAlign: 'right' },
  macroUnit: { fontSize: 12, color: colors.textFaint, fontFamily: 'JetBrains Mono', width: 30 },
  baseHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 20 },
  qtySuffix: { fontSize: 14, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', width: 30, textAlign: 'center' },
  unitToggle: { flexDirection: 'row', backgroundColor: colors.bgScreen, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 13, padding: 3, gap: 2 },
  unitOpt: { paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  unitOptActive: { backgroundColor: colors.brand },
  unitOptText: { fontSize: 14, color: colors.textMuted, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  unitOptTextActive: { color: '#fff' },
  warningBox: { marginTop: 16, backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.2)', borderRadius: 12, padding: 14 },
  warningText: { fontSize: 13, color: colors.warn, fontFamily: 'Inter', lineHeight: 18 },
  warningAction: { fontSize: 13, fontWeight: '600', color: colors.warn, fontFamily: 'Inter', marginTop: 8 },
  saveBtn: { marginTop: 16, backgroundColor: colors.brand, height: 52, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  saveBtnText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
  saveMyFoodsRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, marginTop: 20 },
  checkbox: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  checkboxTick: { fontSize: 12, color: '#fff', fontWeight: '700' },
  saveMyFoodsLabel: { fontSize: 14, color: colors.textSecondary, fontFamily: 'Inter' },
});
