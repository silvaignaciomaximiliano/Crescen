import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Polygon, Path } from 'react-native-svg';
import { colors, radius, space } from '../theme';
import { PrimaryButton } from '../ui/PrimaryButton';

interface Props {
  onOpenSettings: () => void;
  onUseWhoop: () => void;
  onRetry: () => void;
}

export function HealthDeniedScreen({ onOpenSettings, onUseWhoop, onRetry }: Props) {
  return (
    <View style={st.container}>
      {/* Tile amber */}
      <View style={st.tile}>
        <Svg width={28} height={28} viewBox="0 0 24 24">
          <Polygon points="12,2 22,20 2,20" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" />
        </Svg>
        <Text style={st.tileExcl}>!</Text>
      </View>

      <Text style={st.title}>Sin acceso a Apple Salud</Text>
      <Text style={st.subtitle}>
        Crescen no puede leer tu actividad. El balance del día (gasto - comidas) no se va a calcular.
      </Text>

      {/* How to enable card */}
      <View style={st.card}>
        <Text style={st.cardLabel}>CÓMO ACTIVARLO</Text>
        <Text style={st.cardBody}>
          iOS recuerda tu elección, así que el popup no vuelve a aparecer. Actívalo en:
        </Text>
        <Text style={st.cardPath}>Ajustes › Salud › Acceso de apps › Crescen</Text>
      </View>

      {/* Actions */}
      <View style={st.actions}>
        <PrimaryButton label="Abrir Ajustes de Salud" onPress={onOpenSettings} />
        <Pressable style={st.retryBtn} onPress={onRetry}>
          <Text style={st.retryText}>Reintentar</Text>
        </Pressable>
        <Pressable style={st.secondaryBtn} onPress={onUseWhoop}>
          <Text style={st.secondaryText}>Usar Whoop en su lugar</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen, padding: space.xl, justifyContent: 'center' },
  tile: { width: 62, height: 62, borderRadius: 18, backgroundColor: 'rgba(245,165,36,0.1)', alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
  tileExcl: { position: 'absolute', fontSize: 18, fontWeight: '800', color: colors.warn },
  title: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  subtitle: { fontSize: 15, color: colors.textMuted, lineHeight: 22, marginBottom: 24, fontFamily: 'Inter' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 18, marginBottom: 28 },
  cardLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: colors.textFaint, textTransform: 'uppercase', marginBottom: 10 },
  cardBody: { fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 12, fontFamily: 'Inter' },
  cardPath: { fontSize: 13, fontFamily: 'JetBrains Mono', color: colors.textPrimary, backgroundColor: colors.bgInput, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 8, padding: 10, overflow: 'hidden' },
  actions: { gap: 12 },
  retryBtn: { alignItems: 'center', paddingVertical: 12 },
  retryText: { fontSize: 14, fontWeight: '600', color: colors.brandBlue },
  secondaryBtn: { alignItems: 'center', paddingVertical: 8 },
  secondaryText: { fontSize: 13, color: colors.textMuted },
});
