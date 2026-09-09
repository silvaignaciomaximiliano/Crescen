import React, { useState, useEffect } from 'react';
import { View, Text, Pressable, TextInput, Modal, StyleSheet, ActivityIndicator, Share, Platform, KeyboardAvoidingView, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Clipboard from 'expo-clipboard';
import { colors } from '../theme';
import { captureError, addBreadcrumb } from '../lib/sentry';
import { isNetworkError } from '../lib/isNetworkError';

interface InviteCodeModalProps {
  visible: boolean;
  onClose: () => void;
  onGenerate: (opts?: { patient_name?: string; patient_email?: string; notes?: string }) => Promise<string>;
  disabled?: boolean;
}

export function InviteCodeModal({ visible, onClose, onGenerate, disabled }: InviteCodeModalProps) {
  const insets = useSafeAreaInsets();
  const [patientName, setPatientName] = useState('');
  const [patientEmail, setPatientEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (visible) addBreadcrumb({ category: 'ui.modal', message: 'open modal: InviteCodeModal', level: 'info' });
  }, [visible]);

  const handleGenerate = async () => {
    if (!patientName.trim()) { setError('Ingresa el nombre del paciente'); return; }
    if (!patientEmail.trim() || !patientEmail.includes('@')) { setError('Ingresa un email válido'); return; }
    setLoading(true);
    setError(null);
    try {
      const opts: any = { patient_name: patientName.trim(), patient_email: patientEmail.trim().toLowerCase() };
      if (notes.trim()) opts.notes = notes.trim();
      const generatedCode = await onGenerate(opts);
      setCode(generatedCode);
    } catch (e: any) {
      if (!isNetworkError(e)) captureError(e instanceof Error ? e : String(e), { level: 'warning', tags: { area: 'nutri_invite', phase: 'generate_code' } });
      setError(e.message || 'Error al generar código');
    }
    setLoading(false);
  };

  const handleCopy = async () => {
    if (!code) return;
    await Clipboard.setStringAsync(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShare = async () => {
    if (!code) return;
    await Share.share({ message: `Tu código Crescen: ${code}` });
  };

  const handleClose = () => {
    setCode(null);
    setError(null);
    setPatientName('');
    setPatientEmail('');
    setNotes('');
    setCopied(false);
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <KeyboardAvoidingView style={s.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'flex-end' }} keyboardShouldPersistTaps="handled" bounces={false}>
        <View style={[s.sheet, Platform.OS === 'android' && { paddingBottom: insets.bottom }]}>
          {/* Close button */}
          <Pressable style={s.closeBtn} onPress={handleClose}>
            <Text style={s.closeText}>✕</Text>
          </Pressable>

          <Text style={s.title}>Invitar paciente</Text>

          {!code ? (
            <>
              <Text style={s.label}>NOMBRE DEL PACIENTE</Text>
              <TextInput
                style={s.input}
                value={patientName}
                onChangeText={setPatientName}
                placeholder="Nombre completo"
                placeholderTextColor={colors.textFaint}
              />

              <Text style={s.label}>EMAIL DEL PACIENTE</Text>
              <TextInput
                style={s.input}
                value={patientEmail}
                onChangeText={setPatientEmail}
                placeholder="correo@ejemplo.com"
                placeholderTextColor={colors.textFaint}
                keyboardType="email-address"
                autoCapitalize="none"
              />

              <Text style={s.label}>NOTAS</Text>
              <TextInput
                style={[s.input, { height: 70, textAlignVertical: 'top' }]}
                value={notes}
                onChangeText={setNotes}
                placeholder="Notas para este paciente (opcional)"
                placeholderTextColor={colors.textFaint}
                multiline
              />

              {error && <Text style={s.error}>{error}</Text>}

              <Pressable
                style={[s.generateBtn, (loading || disabled) && { opacity: 0.6 }]}
                onPress={handleGenerate}
                disabled={loading || disabled}
              >
                {loading
                  ? <ActivityIndicator color="#fff" />
                  : <Text style={s.generateText}>Generar código</Text>
                }
              </Pressable>

              {disabled && (
                <Text style={s.limitText}>Límite de pacientes alcanzado. Mejora tu plan.</Text>
              )}
            </>
          ) : (
            <View style={s.codeSection}>
              <Text style={s.codeLabel}>CÓDIGO DE INVITACIÓN</Text>
              <Text style={s.codeValue}>{code}</Text>

              <View style={s.codeActions}>
                <Pressable style={s.actionBtn} onPress={handleCopy}>
                  <Text style={s.actionText}>{copied ? 'Copiado ✓' : 'Copiar'}</Text>
                </Pressable>
                <Pressable style={s.actionBtn} onPress={handleShare}>
                  <Text style={s.actionText}>Compartir</Text>
                </Pressable>
              </View>

              <Text style={s.codeHint}>
                Se envió un email a {patientEmail} con el código de invitación. También puedes compartirlo directamente.
              </Text>
            </View>
          )}
        </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(6, 8, 11, 0.85)',
  },
  sheet: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 24,
    paddingBottom: 40,
    borderWidth: 1,
    borderColor: colors.border,
  },
  closeBtn: { position: 'absolute', top: 16, right: 20, zIndex: 10 },
  closeText: { fontSize: 18, color: colors.textMuted },
  title: { fontFamily: 'Inter', fontWeight: '700', fontSize: 20, color: colors.textPrimary, marginBottom: 20 },
  label: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 13,
    height: 48,
    paddingHorizontal: 14,
    fontFamily: 'Inter',
    fontWeight: '400',
    fontSize: 15,
    color: colors.textPrimary,
  },
  error: { fontFamily: 'Inter', fontWeight: '500', fontSize: 13, color: colors.brand, marginTop: 12 },
  generateBtn: {
    backgroundColor: colors.brand,
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 24,
  },
  generateText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },
  limitText: { fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textFaint, textAlign: 'center', marginTop: 10 },
  codeSection: { alignItems: 'center', paddingVertical: 20 },
  codeLabel: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.textFaint,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 12,
  },
  codeValue: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 32,
    color: colors.textPrimary,
    letterSpacing: 6,
  },
  codeActions: { flexDirection: 'row', gap: 16, marginTop: 24 },
  actionBtn: {
    backgroundColor: colors.bgScreen,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 13,
    paddingVertical: 12,
    paddingHorizontal: 20,
  },
  actionText: { fontFamily: 'Inter', fontWeight: '600', fontSize: 14, color: colors.textPrimary },
  codeHint: {
    fontFamily: 'Inter',
    fontWeight: '400',
    fontSize: 12,
    color: colors.textFaint,
    textAlign: 'center',
    marginTop: 20,
    lineHeight: 18,
    paddingHorizontal: 10,
  },
});
