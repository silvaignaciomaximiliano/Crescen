/**
 * ProductFoundCard — displays a product from OFF or cache for one-tap registration.
 *
 * Principle: THIS IS the confirmation screen. No intermediate step.
 * - Quantity is prefilled with serving_size
 * - Macros are editable inline (tap to edit, pencil icon signals affordance)
 * - Verification prompt ABOVE the grid: user reads it before looking at numbers
 * - Quality warning below only if it adds info beyond the verification prompt
 * - "Agregar" = ONE TAP = registered
 */
import React, { useState, useCallback } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, Platform } from 'react-native';
import { colors, radius } from '../theme';
import { fmtNum } from '../utils/format';

let Haptics: any = null;
try { Haptics = require('expo-haptics'); } catch {}

interface Props {
  productName: string;
  brand: string | null;
  kcal100: number;
  prot100: number;
  carb100: number;
  fat100: number;
  nutritionBase: '100g' | '100ml';
  porcionDefaultG: number;
  qualityMessage: string;
  source: 'off' | 'cache';
  onRegister: (gramos: number, macros?: { kcal100: number; prot100: number; carb100: number; fat100: number }, userAdjusted?: boolean, editedName?: string, saveToMyFoods?: boolean) => void;
  onClose: () => void;
  /** Favorite star state */
  isFavorite: boolean;
  onToggleFavorite: () => void;
}

export function ProductFoundCard({
  productName,
  brand,
  kcal100: initialKcal,
  prot100: initialProt,
  carb100: initialCarb,
  fat100: initialFat,
  nutritionBase,
  porcionDefaultG,
  qualityMessage: initialQualityMessage,
  source,
  onRegister,
  onClose,
  isFavorite,
  onToggleFavorite,
}: Props) {
  const [cantidad, setCantidad] = useState(String(porcionDefaultG));
  const unit = nutritionBase === '100ml' ? 'ml' : 'g';

  // Editable name — same tap-to-edit pattern as the macros. No extra step: if the
  // name is fine the user ignores it. Useful when OFF/brand yielded a poor name.
  const [name, setName] = useState(productName);
  const [editingName, setEditingName] = useState(false);

  // Save to "mis alimentos"? Default ON (common case is to keep it for reuse).
  // OFF when the user registers a one-off (a birthday cake, a restaurant dish).
  const [saveToMyFoods, setSaveToMyFoods] = useState(true);

  // Editable macros
  const [kcal100, setKcal100] = useState(String(initialKcal));
  const [prot100, setProt100] = useState(String(initialProt));
  const [carb100, setCarb100] = useState(String(initialCarb));
  const [fat100, setFat100] = useState(String(initialFat));
  const [userAdjusted, setUserAdjusted] = useState(false);

  // Track which field is being edited (null = none)
  const [editingField, setEditingField] = useState<'kcal' | 'prot' | 'carb' | 'fat' | null>(null);

  const kcalNum = parseFloat(kcal100) || 0;
  const protNum = parseFloat(prot100) || 0;
  const carbNum = parseFloat(carb100) || 0;
  const fatNum = parseFloat(fat100) || 0;
  const gramos = parseInt(cantidad) || porcionDefaultG;
  const factor = gramos / 100;

  // Quality message
  const qualityMessage = userAdjusted
    ? 'Valores ajustados por ti'
    : initialQualityMessage;

  const handleFieldEdit = useCallback((field: 'kcal' | 'prot' | 'carb' | 'fat') => {
    setEditingField(field);
    if (!userAdjusted) setUserAdjusted(true);
  }, [userAdjusted]);

  const handleRegister = () => {
    const macros = userAdjusted ? { kcal100: kcalNum, prot100: protNum, carb100: carbNum, fat100: fatNum } : undefined;
    const trimmed = name.trim();
    // Only pass an edited name if it actually changed and is non-empty.
    const editedName = trimmed && trimmed !== productName.trim() ? trimmed : undefined;
    onRegister(gramos, macros, userAdjusted, editedName, saveToMyFoods);
  };

  const handleToggleFav = () => {
    if (Platform.OS !== 'web' && Haptics) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    onToggleFavorite();
  };

  return (
    <View style={st.container}>
      {/* Header: name (tap to edit, same pattern as macros) + brand */}
      <View style={st.header}>
        {editingName ? (
          <TextInput
            style={[st.productName, st.productNameInput]}
            value={name}
            onChangeText={setName}
            onBlur={() => { if (!name.trim()) setName(productName); setEditingName(false); }}
            autoFocus
            selectTextOnFocus
            returnKeyType="done"
            onSubmitEditing={() => { if (!name.trim()) setName(productName); setEditingName(false); }}
            maxLength={60}
          />
        ) : (
          <Pressable style={st.nameRow} onPress={() => setEditingName(true)}>
            <Text style={st.productName} numberOfLines={2}>{name}</Text>
            <Text style={st.namePencil}>✎</Text>
          </Pressable>
        )}
        {brand && <Text style={st.brand}>{brand}</Text>}
      </View>

      {/* Verification prompt — ABOVE the grid so user reads it before looking at numbers.
       * Contextual: OFF source → collaborative data warning; cache → already reviewed;
       * user adjusted → confirmation. */}
      <View style={[st.verifyBanner, userAdjusted && st.verifyBannerOk, source === 'cache' && !userAdjusted && st.verifyBannerNeutral]}>
        <Text style={[st.verifyText, userAdjusted && { color: colors.ok }, source === 'cache' && !userAdjusted && { color: colors.textMuted }]}>
          {userAdjusted
            ? '✓ Valores ajustados por ti'
            : source === 'cache'
              ? `por ${nutritionBase} · toca para corregir`
              : `Base colaborativa · verifica con tu etiqueta`}
        </Text>
      </View>

      {/* Macros grid 2×2 — tap to edit, pencil icon signals affordance */}
      <View style={st.macroGrid}>
        <MacroCell label="KCAL" value={kcal100} editing={editingField === 'kcal'} onTap={() => handleFieldEdit('kcal')} onChange={setKcal100} onBlur={() => setEditingField(null)} />
        <MacroCell label="PROT" value={prot100} suffix="g" editing={editingField === 'prot'} onTap={() => handleFieldEdit('prot')} onChange={setProt100} onBlur={() => setEditingField(null)} />
        <MacroCell label="CARB" value={carb100} suffix="g" editing={editingField === 'carb'} onTap={() => handleFieldEdit('carb')} onChange={setCarb100} onBlur={() => setEditingField(null)} />
        <MacroCell label="GRASA" value={fat100} suffix="g" editing={editingField === 'fat'} onTap={() => handleFieldEdit('fat')} onChange={setFat100} onBlur={() => setEditingField(null)} />
      </View>

      {/* Cantidad input */}
      <View style={st.cantidadRow}>
        <Text style={st.cantidadLabel}>Cantidad</Text>
        <View style={st.cantidadInputWrap}>
          <TextInput
            style={st.cantidadInput}
            value={cantidad}
            onChangeText={(v) => setCantidad(v.replace(/[^0-9]/g, ''))}
            keyboardType="number-pad"
            selectTextOnFocus
            maxLength={4}
          />
          <Text style={st.cantidadUnit}>{unit}</Text>
        </View>
      </View>

      {/* Calculated macros for selected quantity */}
      <View style={st.calcRow}>
        <Text style={st.calcText}>{fmtNum(Math.round(kcalNum * factor))} kcal</Text>
        <Text style={st.calcSep}>·</Text>
        <Text style={st.calcText}>{fmtNum(Math.round(protNum * factor))}g prot</Text>
        <Text style={st.calcSep}>·</Text>
        <Text style={st.calcText}>{fmtNum(Math.round(carbNum * factor))}g carb</Text>
        <Text style={st.calcSep}>·</Text>
        <Text style={st.calcText}>{fmtNum(Math.round(fatNum * factor))}g grasa</Text>
      </View>

      {/* Quality warning — only shown if it adds info beyond the verification banner.
       * Suppressed when: user already adjusted (banner says "✓ ajustados") or when
       * the quality message is a generic "Datos sin verificar" (banner already covers it). */}
      {!userAdjusted && !isGenericQualityMsg(initialQualityMessage) && (
        <Text style={[st.qualityMsg, initialQualityMessage.includes('⚠') && { color: colors.warn }]}>
          {initialQualityMessage}
        </Text>
      )}

      {/* Save to "mis alimentos" toggle — default ON, tap to opt out for one-offs */}
      <Pressable style={st.saveRow} onPress={() => setSaveToMyFoods(v => !v)}>
        <View style={[st.checkbox, saveToMyFoods && st.checkboxOn]}>
          {saveToMyFoods && <Text style={st.checkboxTick}>✓</Text>}
        </View>
        <Text style={st.saveLabel}>Guardar en mis alimentos</Text>
      </Pressable>

      {/* Primary action: ONE TAP = registered */}
      <Pressable style={st.registerBtn} onPress={handleRegister}>
        <Text style={st.registerBtnText}>Agregar</Text>
      </Pressable>

      {/* Favorite star + cancel */}
      <View style={st.secondaryRow}>
        <Pressable onPress={handleToggleFav} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ fontSize: 18, color: isFavorite ? '#F5A524' : '#565E6E' }}>★</Text>
          <Text style={{ fontSize: 13, color: '#8A93A2', fontFamily: 'Inter' }}>
            {isFavorite ? 'En lo de siempre' : 'Guardar en lo de siempre'}
          </Text>
        </Pressable>
        <Pressable onPress={onClose}>
          <Text style={st.cancelLink}>Cancelar</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** Generic quality messages that the verification banner already covers.
 * If the quality message is one of these, it's suppressed to avoid redundancy. */
function isGenericQualityMsg(msg: string): boolean {
  const lower = msg.toLowerCase();
  return lower.includes('datos sin verificar') || lower.includes('revisa los valores');
}

/** Individual macro cell — displays value, tappable to edit inline.
 * Pencil icon (✎) in top-right signals editability without adding a separate button. */
function MacroCell({ label, value, suffix, editing, onTap, onChange, onBlur }: {
  label: string; value: string; suffix?: string;
  editing: boolean; onTap: () => void; onChange: (v: string) => void; onBlur: () => void;
}) {
  return (
    <Pressable style={[st.macroItem, editing && st.macroItemEditing]} onPress={onTap}>
      {!editing && <Text style={st.pencilIcon}>✎</Text>}
      {editing ? (
        <TextInput
          style={st.macroInput}
          value={value}
          onChangeText={(v) => onChange(v.replace(/[^0-9.,]/g, ''))}
          onBlur={onBlur}
          keyboardType="decimal-pad"
          autoFocus
          selectTextOnFocus
        />
      ) : (
        <Text style={st.macroValue}>{fmtNum(parseFloat(value) || 0)}{suffix || ''}</Text>
      )}
      <Text style={st.macroLabel}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  container: {
    padding: 20,
    gap: 14,
  },
  header: {
    gap: 2,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  productName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    fontFamily: 'Inter',
  },
  productNameInput: {
    borderBottomWidth: 1,
    borderBottomColor: colors.brandBlue,
    paddingBottom: 2,
  },
  namePencil: {
    fontSize: 12,
    color: colors.textFaint,
    marginTop: 3,
  },
  brand: {
    fontSize: 13,
    color: colors.textMuted,
    fontFamily: 'Inter',
  },
  macroGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  macroItem: {
    width: '47%',
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: 'center',
    position: 'relative',
  },
  macroItemEditing: {
    borderColor: colors.brandBlue,
    backgroundColor: 'rgba(46,123,232,0.05)',
  },
  pencilIcon: {
    position: 'absolute',
    top: 5,
    right: 8,
    fontSize: 11,
    color: colors.textFaint,
  },
  macroValue: {
    fontSize: 18,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: colors.textPrimary,
  },
  macroInput: {
    fontSize: 18,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: colors.textPrimary,
    textAlign: 'center',
    padding: 0,
    minWidth: 60,
  },
  macroLabel: {
    fontSize: 9,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: colors.textFaint,
    letterSpacing: 0.8,
    marginTop: 2,
  },
  verifyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    backgroundColor: 'rgba(245,165,36,0.08)',
    borderRadius: 8,
  },
  verifyBannerOk: {
    backgroundColor: 'rgba(47,191,113,0.08)',
  },
  verifyBannerNeutral: {
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  verifyText: {
    fontSize: 12,
    fontFamily: 'Inter',
    fontWeight: '500',
    color: colors.warn,
    textAlign: 'center',
  },
  cantidadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  cantidadLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: 'Inter',
  },
  cantidadInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cantidadInput: {
    width: 80,
    height: 44,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.input,
    textAlign: 'center',
    fontSize: 18,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: colors.textPrimary,
  },
  cantidadUnit: {
    fontSize: 14,
    color: colors.textMuted,
    fontFamily: 'Inter',
  },
  calcRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 4,
  },
  calcText: {
    fontSize: 12,
    fontFamily: 'JetBrains Mono',
    color: colors.textSecondary,
  },
  calcSep: {
    fontSize: 12,
    color: colors.textFaint,
  },
  qualityMsg: {
    fontSize: 11,
    fontFamily: 'Inter',
    color: colors.textFaint,
    textAlign: 'center',
  },
  saveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.textFaint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxOn: {
    backgroundColor: colors.brand,
    borderColor: colors.brand,
  },
  checkboxTick: {
    fontSize: 12,
    color: '#fff',
    fontWeight: '700',
  },
  saveLabel: {
    fontSize: 14,
    color: colors.textSecondary,
    fontFamily: 'Inter',
  },
  registerBtn: {
    height: 52,
    backgroundColor: colors.brand,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E2231A',
    shadowOpacity: 0.3,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  registerBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
    fontFamily: 'Inter',
  },
  secondaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  cancelLink: {
    fontSize: 13,
    color: colors.textMuted,
    fontFamily: 'Inter',
  },
});
