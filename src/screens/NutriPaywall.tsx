import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { colors } from '../theme';

interface NutriPaywallProps {
  reason: 'trial_expired' | 'sub_expired';
  onCheckout: () => void;
  onLogout?: () => void;
}

function LockIcon() {
  return (
    <Svg width={40} height={40} viewBox="0 0 24 24" fill="none">
      <Rect x={5} y={11} width={14} height={10} rx={2} stroke={colors.textMuted} strokeWidth={2} />
      <Path d="M8 11V7a4 4 0 018 0v4" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function NutriPaywall({ reason, onCheckout, onLogout }: NutriPaywallProps) {
  const title = reason === 'trial_expired' ? 'Trial expirado' : 'Suscripción vencida';

  return (
    <View style={s.overlay}>
      <View style={s.content}>
        <LockIcon />
        <Text style={s.title}>{title}</Text>
        <Text style={s.subtitle}>Ver planes para continuar gestionando tus pacientes.</Text>
        <Pressable style={s.btn} onPress={onCheckout}>
          <Text style={s.btnText}>Ver planes</Text>
        </Pressable>
        {onLogout && (
          <Pressable style={{ marginTop: 20 }} onPress={onLogout}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textMuted }}>Cerrar sesión</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  overlay: {
    ...(StyleSheet.absoluteFill as object),
    backgroundColor: 'rgba(10, 12, 16, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 100,
  },
  content: {
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  title: {
    fontFamily: 'Inter',
    fontWeight: '700',
    fontSize: 22,
    color: colors.textPrimary,
    marginTop: 20,
    textAlign: 'center',
  },
  subtitle: {
    fontFamily: 'Inter',
    fontWeight: '400',
    fontSize: 14,
    color: colors.textMuted,
    marginTop: 10,
    textAlign: 'center',
    lineHeight: 20,
  },
  btn: {
    marginTop: 28,
    backgroundColor: colors.brand,
    paddingHorizontal: 32,
    paddingVertical: 16,
    borderRadius: 15,
  },
  btnText: {
    fontFamily: 'Inter',
    fontWeight: '700',
    fontSize: 16,
    color: '#fff',
  },
});
