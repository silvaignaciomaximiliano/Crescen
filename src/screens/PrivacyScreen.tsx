import React, { useState } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, Linking, Modal, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Circle } from 'react-native-svg';
import { colors, radius, space } from '../theme';

interface Props {
  onBack: () => void;
  isNutri?: boolean;
}

const SECTIONS = [
  { num: '02', title: 'Información que recopilamos' },
  { num: '04', title: 'Integraciones con terceros' },
  { num: '06', title: 'Datos de salud' },
  { num: '10', title: 'Derechos del usuario' },
];

export function PrivacyScreen({ onBack, isNutri }: Props) {
  const privacyUrl = isNutri ? 'https://crescen.app/privacidad-nutricionista' : 'https://crescen.app/privacidad';
  const insets = useSafeAreaInsets();
  const [deleteModal, setDeleteModal] = useState(false);

  return (
    <View style={st.container}>
      {/* Header */}
      <View style={st.header}>
        {Platform.OS !== 'android' && <Pressable onPress={onBack} style={{ flex: 1 }} hitSlop={12} accessibilityLabel="Volver">
          <Text style={st.back}>‹</Text>
        </Pressable>}
        {Platform.OS === 'android' && <View style={{ flex: 1 }} />}
        <Text style={st.headerTitle}>Privacidad</Text>
        <View style={{ flex: 1 }} />
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={st.content} showsVerticalScrollIndicator={false}>
        {/* Title block */}
        <View style={st.titleBlock}>
          <Text style={st.eyebrow}>POLÍTICA DE PRIVACIDAD</Text>
          <Text style={st.h1}>Tus datos, bajo tu control</Text>
          <View style={st.chip}>
            <View style={st.chipDot} />
            <Text style={st.chipText}>Actualizada · 26 jun 2026</Text>
          </View>
        </View>

        {/* 3 Guarantees */}
        <View style={st.card}>
          <View style={[st.guaranteeRow, st.rowBorder]}>
            <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityLabel="Escudo">
              <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" fill="none" stroke={colors.ok} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={st.guaranteeText}>Nunca vendemos tus datos de salud ni nutrición</Text>
          </View>
          <View style={[st.guaranteeRow, st.rowBorder]}>
            <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityLabel="Ojo">
              <Path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" fill="none" stroke={colors.brandBlue} strokeWidth={2} />
              <Circle cx={12} cy={12} r={3} fill="none" stroke={colors.brandBlue} strokeWidth={2} />
            </Svg>
            <Text style={st.guaranteeText}>Leemos tus métricas solo en modo lectura</Text>
          </View>
          <View style={st.guaranteeRow}>
            <Svg width={20} height={20} viewBox="0 0 24 24" accessibilityLabel="Escudo check">
              <Path d="M9 12l2 2 4-4M12 3l7 4v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V7l7-4z" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
            <Text style={st.guaranteeText}>Solo accedemos a lo que tú autorizas</Text>
          </View>
        </View>

        {/* Content index */}
        <Text style={st.sectionLabel}>CONTENIDO</Text>
        <View style={st.card}>
          {SECTIONS.map((s, i) => (
            <Pressable
              key={s.num}
              style={[st.indexRow, i < SECTIONS.length - 1 && st.rowBorder]}
              onPress={() => Linking.openURL(privacyUrl)}
              accessibilityLabel={s.title}
            >
              <Text style={st.indexNum}>{s.num}</Text>
              <Text style={st.indexTitle}>{s.title}</Text>
              <Text style={st.indexChevron}>›</Text>
            </Pressable>
          ))}
        </View>

        {/* Delete account */}
        <Pressable
          style={st.deleteCard}
          onPress={() => setDeleteModal(true)}
          accessibilityLabel="Eliminar mi cuenta y datos"
        >
          <Svg width={20} height={20} viewBox="0 0 24 24">
            <Path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" fill="none" stroke={colors.brand} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
          <View style={{ flex: 1 }}>
            <Text style={st.deleteTitle}>Eliminar mi cuenta y datos</Text>
            <Text style={st.deleteSub}>contact@crescen.app</Text>
          </View>
          <Text style={st.deleteChevron}>›</Text>
        </Pressable>
      </ScrollView>

      {/* Footer button */}
      <View style={[st.footer, { paddingBottom: (Platform.OS === 'android' ? insets.bottom : 0) + 18 }]}>
        <Pressable style={st.footerBtn} onPress={() => Linking.openURL(privacyUrl)} accessibilityLabel="Ver versión completa">
          <Text style={st.footerBtnText}>Ver versión completa en crescen.app</Text>
          <Svg width={16} height={16} viewBox="0 0 24 24"><Path d="M7 17L17 7M9 7h8v8" fill="none" stroke={colors.textMuted} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </Pressable>
      </View>

      {/* Delete confirm modal */}
      <Modal visible={deleteModal} transparent animationType="fade">
        <Pressable style={st.modalOverlay} onPress={() => setDeleteModal(false)}>
          <View style={st.modalSheet}>
            <Text style={st.modalTitle}>Eliminar cuenta</Text>
            <Text style={st.modalBody}>
              Esto eliminará permanentemente tu cuenta y todos tus datos. Esta acción no se puede deshacer.
            </Text>
            <Pressable style={st.modalDestructBtn} onPress={() => { setDeleteModal(false); Linking.openURL('mailto:contact@crescen.app?subject=Eliminar%20mi%20cuenta%20Crescen'); }}>
              <Text style={st.modalDestructText}>Enviar solicitud de eliminación</Text>
            </Pressable>
            <Pressable style={st.modalCancelBtn} onPress={() => setDeleteModal(false)}>
              <Text style={st.modalCancelText}>Cancelar</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>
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
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, paddingHorizontal: 16, paddingVertical: 4 },
  guaranteeRow: { flexDirection: 'row', alignItems: 'center', gap: 13, paddingVertical: 14 },
  guaranteeText: { flex: 1, fontSize: 14, color: colors.textPrimary, lineHeight: 20, fontFamily: 'Inter' },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  sectionLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 2 },
  indexRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 14 },
  indexNum: { fontFamily: 'JetBrains Mono', fontSize: 12, color: colors.brand, width: 20, fontWeight: '700' },
  indexTitle: { flex: 1, fontSize: 15, color: colors.textPrimary, fontFamily: 'Inter' },
  indexChevron: { fontSize: 16, color: colors.textFaint },
  deleteCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: 'rgba(226,35,26,0.25)', borderRadius: 16, padding: 16 },
  deleteTitle: { fontSize: 15, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' },
  deleteSub: { fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' },
  deleteChevron: { fontSize: 16, color: colors.brand },
  footer: { position: 'absolute', bottom: 0, left: 0, right: 0, padding: 18, backgroundColor: colors.bgScreen },
  footerBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, height: 50, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.button },
  footerBtnText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  modalSheet: { backgroundColor: colors.bgCard, borderRadius: 20, padding: 24, width: '100%', maxWidth: 340 },
  modalTitle: { fontSize: 18, fontWeight: '700', color: colors.textPrimary, marginBottom: 10, fontFamily: 'Inter' },
  modalBody: { fontSize: 14, color: colors.textSecondary, lineHeight: 21, marginBottom: 20, fontFamily: 'Inter' },
  modalDestructBtn: { backgroundColor: colors.brand, borderRadius: 14, height: 48, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  modalDestructText: { fontSize: 15, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
  modalCancelBtn: { alignItems: 'center', paddingVertical: 10 },
  modalCancelText: { fontSize: 14, color: colors.textMuted, fontFamily: 'Inter' },
});
