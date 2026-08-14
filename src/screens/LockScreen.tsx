import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import * as LocalAuthentication from 'expo-local-authentication';
import { CrescenLogo } from '../ui/CrescenLogo';
import { colors } from '../theme';

interface Props {
  onUnlock: () => void;
  onSignOut: () => void;
}

export function LockScreen({ onUnlock, onSignOut }: Props) {
  const isAuthenticating = React.useRef(false);

  const attempt = async () => {
    if (isAuthenticating.current) return;
    isAuthenticating.current = true;
    try {
      const { success } = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Ingresa a Crescen',
        fallbackLabel: 'Usar contraseña del dispositivo',
        disableDeviceFallback: false,
      });
      if (success) onUnlock();
    } catch {
      // Hardware unavailable or cancelled — stay on lock screen
    }
    isAuthenticating.current = false;
  };

  // Auto-attempt on mount
  useEffect(() => {
    if (Platform.OS !== 'web') attempt();
  }, []);

  return (
    <View style={s.container}>
      <View style={s.content}>
        <CrescenLogo size={24} />

        <View style={s.iconWrap}>
          <Svg width={32} height={32} viewBox="0 0 24 24">
            <Rect x={5} y={11} width={14} height={10} rx={2} fill="none" stroke={colors.textPrimary} strokeWidth={1.8} />
            <Path d="M8 11V7a4 4 0 018 0v4" fill="none" stroke={colors.textPrimary} strokeWidth={1.8} strokeLinecap="round" />
            <Path d="M12 15v2" fill="none" stroke={colors.textPrimary} strokeWidth={1.8} strokeLinecap="round" />
          </Svg>
        </View>

        <Text style={s.title}>Crescen bloqueado</Text>
        <Text style={s.sub}>Verifica tu identidad para continuar</Text>

        <Pressable style={s.primaryBtn} onPress={attempt}>
          <Text style={s.primaryText}>Desbloquear</Text>
        </Pressable>

        <Pressable style={s.secondaryBtn} onPress={onSignOut}>
          <Text style={s.secondaryText}>Usar contraseña</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bgScreen,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    alignItems: 'center',
    paddingHorizontal: 32,
    gap: 14,
  },
  iconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(255,255,255,0.04)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 40,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.textPrimary,
    fontFamily: 'Inter',
    textAlign: 'center',
    marginTop: 4,
  },
  sub: {
    fontSize: 13,
    color: colors.textMuted,
    fontFamily: 'Inter',
    textAlign: 'center',
    lineHeight: 19,
  },
  primaryBtn: {
    width: '100%',
    height: 50,
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.15)',
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  primaryText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
    fontFamily: 'Inter',
  },
  secondaryBtn: {
    paddingVertical: 10,
  },
  secondaryText: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textFaint,
    fontFamily: 'Inter',
  },
});
