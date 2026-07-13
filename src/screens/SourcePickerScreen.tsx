import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { HealthSource } from '../hooks/useHealthKit';
import { useWhoopAuth } from '../hooks/useWhoopAuth';

interface Props {
  onSelect: (source: HealthSource, label?: string) => void;
  onBack?: () => void;
}

type Option = { id: HealthSource; label: string; sub: string; available: boolean };

const OPTIONS_IOS: Option[] = [
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Apple Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Garmin', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Samsung Galaxy Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Fitbit', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Oura', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Xiaomi / Amazfit', sub: 'Disponible', available: true },
];

const OPTIONS_ANDROID: Option[] = [
  { id: 'whoop', label: 'Whoop', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Samsung Galaxy Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Garmin', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Huawei Watch', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Fitbit', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Xiaomi / Amazfit', sub: 'Disponible', available: true },
  { id: 'apple', label: 'Oura', sub: 'Disponible', available: true },
];

export function SourcePickerScreen({ onSelect, onBack }: Props) {
  const { status: whoopStatus } = useWhoopAuth();

  return (
    <View style={st.container}>
      {onBack && (
        <Pressable onPress={onBack} style={{ position: 'absolute', top: 20, left: 22, zIndex: 1, paddingVertical: 8, paddingHorizontal: 4 }}>
          <Text style={{ fontSize: 15, color: colors.textMuted, fontFamily: 'Inter' }}>‹ Volver</Text>
        </Pressable>
      )}
      <Text style={st.title}>¿Qué usas para medir tu recuperación?</Text>
      <Text style={st.subtitle}>Sincronizamos tu gasto calórico, sueño y métricas de recuperación.</Text>

      <View style={st.list}>
        {(Platform.OS === 'android' ? OPTIONS_ANDROID : OPTIONS_IOS).map((opt, idx) => {
          const isConnected = opt.id === 'whoop' && whoopStatus === 'connected';
          return (
            <Pressable
              key={idx}
              style={[st.row, !opt.available && { opacity: 0.5 }, isConnected && { borderColor: colors.ok }]}
              onPress={() => opt.available && opt.id && onSelect(opt.id, opt.label)}
              disabled={!opt.available}
            >
              <View style={st.iconWrap}>
                {opt.id === 'whoop' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M13 2L3 14h9l-1 8 10-12h-9l1-8" fill="none" stroke={isConnected ? colors.ok : colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
                {opt.id === 'apple' && <Svg width={22} height={22} viewBox="0 0 24 24"><Path d="M20.84 4.61a5.5 5.5 0 00-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 00-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 000-7.78z" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>}
                {!opt.id && <Svg width={22} height={22} viewBox="0 0 24 24"><Circle cx={12} cy={12} r={9} fill="none" stroke={colors.textFaint} strokeWidth={2} /></Svg>}
              </View>
              <View style={{ flex: 1 }}>
                <Text style={st.optLabel}>{opt.label}</Text>
                <Text style={[st.optSub, isConnected && { color: colors.ok }]}>{isConnected ? '✓ Conectado' : opt.sub}</Text>
              </View>
              <Text style={{ fontSize: 16, color: opt.available ? colors.textFaint : 'transparent' }}>›</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center' },
  title: { fontSize: 25, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  subtitle: { fontSize: 15, color: colors.textMuted, marginBottom: 32, lineHeight: 22, fontFamily: 'Inter' },
  list: { gap: 10, marginBottom: 32 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.card },
  iconWrap: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.04)', alignItems: 'center', justifyContent: 'center' },
  optLabel: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
  optSub: { fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' },
});
