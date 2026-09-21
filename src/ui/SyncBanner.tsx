/**
 * SyncBanner — temporary confirmation after pull-to-refresh.
 * Shows sync time on success, or error message on failure.
 * Auto-dismisses after a few seconds.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors } from '../theme';

interface Props {
  /** null = hidden, 'success' = show time, 'error' = mensaje en rojo, 'info' = mensaje neutro (no es un fallo) */
  type: 'success' | 'error' | 'info' | null;
  /** ISO timestamp of last successful sync (for success state) */
  syncTime?: Date | null;
  /** Error message (for error state) */
  message?: string;
  /** Called when banner should hide */
  onDismiss: () => void;
}

export function SyncBanner({ type, syncTime, message, onDismiss }: Props) {
  useEffect(() => {
    if (!type) return;
    const ms = type === 'error' ? 5000 : 3000;
    const timer = setTimeout(onDismiss, ms);
    return () => clearTimeout(timer);
  }, [type]);

  if (!type) return null;

  const timeStr = syncTime
    ? syncTime.toLocaleTimeString('es-CL', { hour: 'numeric', minute: '2-digit', hour12: true })
    : '';

  return (
    <View style={s.banner}>
      {type === 'success' && !message ? (
        <Text style={s.text}>Sincronizado · {timeStr}</Text>
      ) : (
        <Text style={[s.text, type === 'error' && s.textError]}>{message || 'Error al sincronizar'}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  banner: {
    paddingVertical: 6,
    marginBottom: 8,
    alignItems: 'center',
  },
  text: {
    fontFamily: 'Inter',
    fontWeight: '400',
    fontSize: 12,
    color: colors.textMuted,
  },
  textError: {
    color: colors.alert,
  },
});
