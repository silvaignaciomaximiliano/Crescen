/**
 * ManualGtinEntry — fallback input for GTIN when camera fails.
 *
 * Only shown when the scanner fails puntually (damaged code, bad lighting).
 * NOT a substitute for the scanner — the scanner is the primary path.
 *
 * Validates: digits only, length 8 (EAN-8), 12 (UPC-A), or 13 (EAN-13).
 */
import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet } from 'react-native';
import { colors, radius } from '../theme';

interface Props {
  onSubmit: (gtin: string) => void;
  onCancel: () => void;
  initialGtin?: string;
}

const VALID_LENGTHS = [8, 12, 13];

export function ManualGtinEntry({ onSubmit, onCancel, initialGtin }: Props) {
  const [value, setValue] = useState(initialGtin || '');
  const [error, setError] = useState<string | null>(null);

  const handleChange = (text: string) => {
    // Only allow digits
    const clean = text.replace(/[^0-9]/g, '').slice(0, 13);
    setValue(clean);
    if (error) setError(null);
  };

  const handleSubmit = () => {
    const trimmed = value.trim();
    if (!trimmed) {
      setError('Ingresa el código de barras');
      return;
    }
    if (!VALID_LENGTHS.includes(trimmed.length)) {
      setError('Código inválido. Ingresa 8, 12 o 13 dígitos.');
      return;
    }
    onSubmit(trimmed);
  };

  return (
    <View style={st.container}>
      <Text style={st.title}>Ingresa el código de barras</Text>
      <Text style={st.subtitle}>Escribe los números debajo del código de barras del envase</Text>

      <TextInput
        style={[st.input, error && st.inputError]}
        value={value}
        onChangeText={handleChange}
        placeholder="7802910008120"
        placeholderTextColor={colors.textFaint}
        keyboardType="number-pad"
        maxLength={13}
        autoFocus
        returnKeyType="search"
        onSubmitEditing={handleSubmit}
      />

      {error && <Text style={st.error}>{error}</Text>}

      <View style={st.actions}>
        <Pressable style={st.primaryBtn} onPress={handleSubmit}>
          <Text style={st.primaryBtnText}>Buscar</Text>
        </Pressable>
        <Pressable style={st.cancelBtn} onPress={onCancel}>
          <Text style={st.cancelBtnText}>Cancelar</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: {
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    fontFamily: 'Inter',
  },
  subtitle: {
    fontSize: 13,
    color: colors.textMuted,
    fontFamily: 'Inter',
    marginBottom: 4,
  },
  input: {
    height: 54,
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.input,
    paddingHorizontal: 16,
    fontSize: 20,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: colors.textPrimary,
    letterSpacing: 2,
    textAlign: 'center',
  },
  inputError: {
    borderColor: colors.alert,
  },
  error: {
    fontSize: 12,
    color: colors.alert,
    fontFamily: 'Inter',
    textAlign: 'center',
  },
  actions: {
    gap: 10,
    marginTop: 8,
  },
  primaryBtn: {
    height: 50,
    backgroundColor: colors.brand,
    borderRadius: radius.button,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
    fontFamily: 'Inter',
  },
  cancelBtn: {
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    color: colors.textMuted,
    fontFamily: 'Inter',
  },
});
