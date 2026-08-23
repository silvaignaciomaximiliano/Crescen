import React from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Linking, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import { colors, radius } from '../theme';

interface Props {
  onBack: () => void;
  isNutri?: boolean;
}

const SECTIONS = [
  { num: '04', title: 'Suscripciones y pagos' },
  { num: '07', title: 'Reembolsos' },
  { num: '08', title: 'Uso aceptable' },
  { num: '14', title: 'Limitación de responsabilidad' },
  { num: '19', title: 'Ley aplicable · Chile' },
];

export function TermsScreen({ onBack, isNutri }: Props) {
  const insets = useSafeAreaInsets();
  const termsUrl = isNutri ? 'https://crescen.app/terminos-nutricionista' : 'https://crescen.app/terminos';
  return (
    <View style={st.container}>
      {/* Header */}
      <View style={st.header}>
        {Platform.OS !== 'android' && <Pressable onPress={onBack} style={{ flex: 1 }} hitSlop={12} accessibilityLabel="Volver">
          <Text style={st.back}>‹</Text>
        </Pressable>}
        {Platform.OS === 'android' && <View style={{ flex: 1 }} />}
        <Text style={st.headerTitle}>Términos de uso</Text>
        <View style={{ flex: 1 }} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {/* Title block */}
        <View style={st.titleBlock}>
          <Text style={st.eyebrow}>TÉRMINOS DE USO</Text>
          <Text style={st.h1}>Las reglas, sin letra chica</Text>
          <View style={st.chip}>
            <View style={st.chipDot} />
            <Text style={st.chipText}>Actualizados · 26 jun 2026</Text>
          </View>
        </View>

        {/* Intro card */}
        <View style={st.card}>
          <Text style={st.introText}>
            Al crear una cuenta o usar Crescen, aceptas estos Términos. Crescen es una herramienta de seguimiento{' '}
            <Text style={{ color: colors.textPrimary, fontWeight: '600' }}>informativa</Text> — no reemplaza el criterio de profesionales de la salud.
          </Text>
        </View>

        {/* Content index */}
        <Text style={st.sectionLabel}>CONTENIDO</Text>
        <View style={st.card}>
          {SECTIONS.map((s, i) => (
            <Pressable
              key={s.num}
              style={[st.indexRow, i < SECTIONS.length - 1 && st.rowBorder]}
              onPress={() => Linking.openURL(termsUrl)}
              accessibilityLabel={s.title}
            >
              <Text style={st.indexNum}>{s.num}</Text>
              <Text style={st.indexTitle}>{s.title}</Text>
              <Text style={st.indexChevron}>›</Text>
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {/* Footer button */}
      <View style={[st.footer, { paddingBottom: (Platform.OS === 'android' ? insets.bottom : 0) + 18 }]}>
        <Pressable style={st.footerBtn} onPress={() => Linking.openURL(termsUrl)} accessibilityLabel="Ver versión completa">
          <Text style={st.footerBtnText}>Ver versión completa en crescen.app</Text>
          <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M7 17L17 7M9 7h8v8" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  back: { fontSize: 15, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' },
  headerTitle: { fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' },
  content: { padding: 18, gap: 16, paddingBottom: 90 },
  titleBlock: { marginBottom: 4 },
  eyebrow: { fontSize: 10, letterSpacing: 1.4, color: colors.brand, fontFamily: 'JetBrains Mono', fontWeight: '700', marginBottom: 8 },
  h1: { fontSize: 24, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4, lineHeight: 28, marginBottom: 10, fontFamily: 'Inter' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 100, paddingVertical: 6, paddingHorizontal: 12, alignSelf: 'flex-start' },
  chipDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.ok },
  chipText: { fontSize: 11, color: colors.textMuted, fontFamily: 'JetBrains Mono' },
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 14 },
  introText: { fontSize: 14, color: colors.textSecondary, lineHeight: 22, fontFamily: 'Inter' },
  sectionLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 2 },
  indexRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  indexNum: { fontFamily: 'JetBrains Mono', fontSize: 12, color: colors.brand, width: 20, fontWeight: '700' },
  indexTitle: { flex: 1, fontSize: 15, color: colors.textPrimary, fontFamily: 'Inter' },
  indexChevron: { fontSize: 16, color: colors.textFaint },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 18, backgroundColor: colors.bgScreen },
  footerBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, height: 50, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.button },
  footerBtnText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
});
