import React, { useState, useRef } from 'react';
import { View, Text, ScrollView, Pressable, StyleSheet, ActivityIndicator, RefreshControl, Animated } from 'react-native';
import { colors, radius, space } from '../theme';
import { Card } from '../ui/Card';
import { TodayContextBlock } from '../ui/TodayContextBlock';
import { fmtNum } from '../utils/format';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { useFoodLog } from '../hooks/useFoodLog';
import { useAppStorage } from '../hooks/useAppStorage';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useHealthKit } from '../hooks/useHealthKit';
import { useAppleSleep } from '../hooks/useAppleSleep';
import { useSubscription } from '../hooks/useSubscription';

interface Props {
  onOpenRegistrar: (addFood: any, addFoodToHistory: any, userFoods: any[]) => void;
  onOpenConfig: () => void;
  onOpenProgreso?: (section: 'calorias' | 'proteina') => void;
  onOpenPaywall?: () => void;
}

export function HoyScreen({ onOpenRegistrar, onOpenConfig, onOpenProgreso, onOpenPaywall }: Props) {
  const { profile } = useAppStorage();
  const { status: whoopStatus } = useWhoopAuth();
  const { metrics, loading, refreshing, lastUpdated, needsReconnect, cycleDateKey, refresh } = useWearableMetrics();
  const { foods, removeFood, addFood, addFoodToHistory, getUserFoods } = useFoodLog(cycleDateKey);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const { source } = useHealthKit();
  const appleSleep = useAppleSleep();
  const { sub } = useSubscription();

  // Footer hide/show on scroll
  const footerY = useRef(new Animated.Value(0)).current;
  const lastY = useRef(0);

  const onScroll = (e: any) => {
    const y = e.nativeEvent.contentOffset.y;
    const { layoutMeasurement, contentSize } = e.nativeEvent;
    const nearBottom = y + layoutMeasurement.height >= contentSize.height - 24;
    const goingDown = y > lastY.current && y > 24;
    const hide = goingDown && !nearBottom;
    Animated.timing(footerY, {
      toValue: hide ? 120 : 0,
      duration: 200,
      useNativeDriver: true,
    }).start();
    lastY.current = y;
  };

  const goal = profile?.goal ?? 'deficit';
  const weight = parseFloat(profile?.weight ?? '75');
  const proteinPerKg = parseFloat(profile?.protKg ?? '2');
  const protGoal = Math.round(weight * proteinPerKg);

  const totalIng = foods.reduce((s, f) => s + f.kcal, 0);
  const totalProt = foods.reduce((s, f) => s + f.prot, 0);
  const balance = totalIng - metrics.kcalBurned;
  const protPct = protGoal > 0 ? Math.round(totalProt / protGoal * 100) : 0;

  // Balance state
  const hasWearableData = (source !== null || whoopStatus === 'connected') && metrics.kcalBurned > 0;
  const balancePct = hasWearableData ? Math.round(totalIng / metrics.kcalBurned * 100) : 0;
  const balanceInGoal = (() => {
    if (!hasWearableData) return null;
    if (goal === 'deficit') return balance < 0 && balancePct >= parseInt(profile?.balanceMin ?? '70');
    if (goal === 'super') return balance > 0;
    return balancePct >= 90 && balancePct <= 110;
  })();

  const balanceColor = balanceInGoal === null ? colors.textMuted : balanceInGoal ? colors.ok : colors.warn;
  const balanceLabel = balanceInGoal === null ? 'SIN DATOS' : balanceInGoal ? 'EN OBJETIVO' : 'FUERA DE RANGO';
  const balanceSub = (() => {
    if (balanceInGoal === null) return '';
    if (balanceInGoal) return 'Dentro de tu rango de déficit objetivo.';
    if (balance > 0) return 'Comiste por encima de tu gasto.';
    return 'Déficit más agresivo que tu objetivo.';
  })();
  const protColor = protPct >= 80 ? colors.ok : protPct >= 50 ? colors.warn : colors.alert;

  const dateStr = (() => {
    const d = new Date();
    const days = ['DOM', 'LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB'];
    const months = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
    return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`;
  })();

  if (loading && !lastUpdated) {
    return (
      <View style={[s.container, { alignItems: 'center', justifyContent: 'center' }]}>
        <ActivityIndicator color={colors.brand} size="large" />
        <Text style={{ color: colors.textMuted, fontSize: 12, marginTop: 10 }}>Cargando...</Text>
      </View>
    );
  }

  return (
    <View style={s.container}>
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.brand} />}
      >
        {/* Header */}
        <View style={s.header}>
          <View>
            <Text style={s.headerTitle}>Hoy</Text>
            <Text style={s.headerDate}>{dateStr}</Text>
          </View>
          <Pressable style={s.configBtn} onPress={onOpenConfig}>
            <View style={s.configIcon} />
          </Pressable>
        </View>

        {/* Banner reconexión — solo si NO hay datos recientes */}
        {(needsReconnect || whoopStatus === 'error') && metrics.kcalBurned === 0 && (
          <View style={s.reconnectBanner}>
            <Text style={s.reconnectTitle}>Conexión expirada</Text>
            <Text style={s.reconnectSub}>Ve a Configuración para reconectar tu Whoop.</Text>
          </View>
        )}

        {/* Banner trial expira pronto — solo si quedan 2 días o menos */}
        {sub.status === 'trial' && sub.daysLeft <= 2 && sub.daysLeft > 0 && (
          <Pressable style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 14, padding: 14, marginBottom: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }} onPress={onOpenPaywall}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: 'Inter', fontWeight: '600', fontSize: 13, color: '#F5A524' }}>Tu trial termina en {sub.daysLeft} día{sub.daysLeft > 1 ? 's' : ''}</Text>
              <Text style={{ fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textMuted, marginTop: 2 }}>Ver planes →</Text>
            </View>
          </Pressable>
        )}

        {/* BALANCE hero */}
        <Pressable onPress={() => onOpenProgreso?.('calorias')} style={[s.balanceCard, { borderColor: balanceInGoal === null ? colors.border : balanceInGoal ? 'rgba(47,191,113,0.28)' : 'rgba(245,165,36,0.28)' }]}>
          <Text style={[s.balanceLabel, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{balanceLabel}</Text>
          <View style={s.balanceRow}>
            <Text style={[s.balanceNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>
              {hasWearableData ? `${balance < 0 ? '−' : '+'}${fmtNum(Math.abs(balance))}` : '—'}
            </Text>
            {hasWearableData && <Text style={s.balanceUnit}>kcal hoy</Text>}
          </View>
          {balanceSub ? <Text style={[s.balanceSub, { borderBottomWidth: 1, borderBottomColor: balanceInGoal ? 'rgba(47,191,113,0.15)' : 'rgba(245,165,36,0.15)', paddingBottom: 14 }]}>{balanceSub}</Text> : null}
          {!hasWearableData && <Text style={{ fontSize: 13, color: colors.textMuted, marginBottom: 14, fontFamily: 'Inter' }}>Conecta tu wearable para ver el balance</Text>}
          <View style={s.equation}>
            <View style={s.eqItem}>
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{hasWearableData ? fmtNum(metrics.kcalBurned) : '—'}</Text>
              <Text style={s.eqLabel}>GASTO</Text>
            </View>
            <Text style={s.eqOp}>−</Text>
            <View style={s.eqItem}>
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>{fmtNum(totalIng)}</Text>
              <Text style={s.eqLabel}>COMIDAS</Text>
            </View>
            <Text style={s.eqOp}>=</Text>
            <View style={[s.eqItem, { alignItems: 'flex-end' }]}>
              <Text style={[s.eqNum, balanceInGoal === null ? s.cMuted : balanceInGoal ? s.cOk : s.cWarn]}>
                {hasWearableData ? `${balance < 0 ? '−' : '+'}${fmtNum(Math.abs(balance))}` : '—'}
              </Text>
              <Text style={s.eqLabel}>BALANCE</Text>
            </View>
          </View>
        </Pressable>

        {/* Proteína inline */}
        <Pressable onPress={() => onOpenProgreso?.('proteina')}>
        <Card style={s.protCard}>
          <View style={s.protRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.sectionLabel}>PROTEÍNA</Text>
              <View style={s.protBar}>
                <View style={[s.protFill, { width: `${Math.min(protPct, 100)}%`, backgroundColor: protColor }]} />
              </View>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[s.protNum, s.cPrimary]}>{fmtNum(totalProt)}<Text style={s.protGoal}>/{fmtNum(protGoal)}g</Text></Text>
            </View>
          </View>
        </Card>
        </Pressable>

        {/* Context block (Whoop or Apple) */}
        <TodayContextBlock
          source={source}
          whoopMetrics={{ recovery: metrics.recovery, sleep: metrics.sleep, strain: metrics.strain }}
          appleSleep={source === 'apple' ? { todayMinutes: appleSleep.todayMinutes, last7: appleSleep.last7, avgMinutes: appleSleep.avgMinutes } : undefined}
        />

        {/* Registro del día */}
        {foods.length > 0 && (
          <View>
            <Text style={[s.sectionLabel, { marginBottom: 10 }]}>REGISTRO DEL DÍA · {foods.length} COMIDA{foods.length !== 1 ? 'S' : ''}</Text>
            {foods.map(food => {
              const parts = food.name.split(' · ');
              const isGrouped = food.subItems && food.subItems.length > 0;
              const displayName = parts.length >= 2 ? `${parts[0]} · ${parts[1]}` : food.name;
              const prep = parts.length >= 3 ? parts[2] : null;
              const portions = food.grPerServing > 0 && parts.length >= 4 ? Math.round(food.grPerServing / (parseInt(parts[3]) || food.grPerServing) * 10) / 10 : 1;
              const isExpanded = expandedId === food.id;
              const hasMultiServ = food.servings > 1;
              return (
                <Pressable key={food.id} style={s.foodRow} onPress={() => setExpandedId(isExpanded ? null : food.id)}>
                  <View style={s.foodDot} />
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={s.foodName}>{displayName}</Text>
                      <Text style={{ fontSize: 12, color: '#565E6E' }}>{isExpanded ? '▾' : '▸'}</Text>
                    </View>
                    {/* Collapsed info */}
                    {isGrouped ? (
                      <Text style={s.foodMeta}>{food.subItems!.length} alimentos · {fmtNum(food.kcal)} kcal · {fmtNum(food.prot)}g prot</Text>
                    ) : (
                      <Text style={s.foodMeta}>{hasMultiServ ? `${food.servings} porc · ` : ''}{fmtNum(food.kcal)} kcal · {fmtNum(food.prot)}g prot</Text>
                    )}
                    {/* Expanded detail */}
                    {isExpanded && hasMultiServ && !isGrouped && (
                      <View style={{ marginTop: 6 }}>
                        <Text style={s.foodSub}>{food.servings} porciones · {fmtNum(Math.round(food.grPerServing / food.servings))}g c/u · {fmtNum(Math.round(food.kcal / food.servings))} kcal/porción</Text>
                      </View>
                    )}
                    {isExpanded && !isGrouped && !hasMultiServ && (
                      <View style={{ marginTop: 6 }}>
                        <Text style={s.foodSub}>{fmtNum(food.grPerServing)}g · P:{fmtNum(food.prot)}g · C:{fmtNum(food.carb)}g · G:{fmtNum(food.fat)}g</Text>
                        {prep && <Text style={s.foodSub}>Preparación: {prep}</Text>}
                      </View>
                    )}
                    {isExpanded && isGrouped && food.subItems && (
                      <View style={{ marginTop: 8, gap: 6 }}>
                        {food.subItems.map((sub, idx) => {
                          const subParts = sub.name.split(' · ');
                          const subName = subParts.length >= 2 ? `${subParts[0]} · ${subParts[1]}` : sub.name;
                          const subPrep = subParts.length >= 3 ? subParts[2] : null;
                          return (
                            <View key={idx} style={{ paddingLeft: 4 }}>
                              <Text style={{ fontSize: 13, fontWeight: '600', color: colors.textPrimary }}>{subName}</Text>
                              <Text style={s.foodSub}>{fmtNum(sub.gr)}g · {fmtNum(sub.kcal)} kcal · {fmtNum(sub.prot)}g prot</Text>
                              {subPrep && <Text style={s.foodSub}>Preparación: {subPrep}</Text>}
                            </View>
                          );
                        })}
                      </View>
                    )}
                  </View>
                  <Pressable onPress={() => removeFood(food.id)} hitSlop={8}>
                    <Text style={s.foodDel}>✕</Text>
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        )}

        {foods.length === 0 && (
          <View style={{ alignItems: 'center', paddingVertical: 24 }}>
            <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter' }}>Toca + para registrar tu primera comida del día</Text>
          </View>
        )}

        <View style={{ height: 12 }} />
      </ScrollView>

      {/* Footer CTA — always visible */}
      <View>
        <View style={s.footerWrap}>
          <Pressable style={s.cta} onPress={() => onOpenRegistrar(addFood, addFoodToHistory, getUserFoods())}>
            <Text style={s.ctaPlus}>+</Text>
            <Text style={s.ctaText}>Registrar</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  scroll: { flex: 1 },
  content: { padding: space.md, gap: 12, paddingBottom: 12 },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10 },
  headerTitle: { fontSize: 22, fontWeight: '800', color: colors.textPrimary, letterSpacing: -0.4 },
  headerDate: { fontSize: 12, color: colors.textFaint, fontFamily: 'JetBrains Mono', marginTop: 2 },
  configBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  configIcon: { width: 16, height: 16, borderRadius: 999, borderWidth: 2, borderColor: colors.textMuted },

  // Reconnect
  reconnectBanner: { backgroundColor: 'rgba(226,35,26,0.1)', borderWidth: 1, borderColor: 'rgba(226,35,26,0.3)', borderRadius: radius.card, padding: 14 },
  reconnectTitle: { fontSize: 13, fontWeight: '600', color: colors.alert, marginBottom: 4 },
  reconnectSub: { fontSize: 12, color: colors.textSecondary },

  // Balance
  balanceCard: { borderRadius: 20, padding: 18, borderWidth: 1, backgroundColor: colors.bgCard },
  balanceLabel: { fontSize: 11, letterSpacing: 0.8, fontFamily: 'JetBrains Mono', fontWeight: '700', marginBottom: 14 },
  balanceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 18 },
  balanceNum: { fontSize: 42, fontFamily: 'JetBrains Mono', fontWeight: '700', lineHeight: 50 },
  balanceUnit: { fontSize: 16, color: colors.textMuted },
  balanceSub: { fontSize: 12, color: colors.textMuted, marginBottom: 14 },

  // Equation
  equation: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  eqItem: {},
  eqNum: { fontSize: 19, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  eqLabel: { fontSize: 9, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '400', letterSpacing: 0.5, marginTop: 2 },
  eqOp: { fontSize: 15, color: colors.textFaint },

  // Protein
  protCard: { padding: 13, paddingHorizontal: 18 },
  protRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  protBar: { height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.08)', overflow: 'hidden', marginTop: 7 },
  protFill: { height: '100%', borderRadius: 3 },
  protNum: { fontSize: 19, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  protGoal: { fontSize: 12, color: colors.textMuted },

  // Section label
  sectionLabel: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase' },

  // Colors
  cOk: { color: colors.ok },
  cWarn: { color: colors.warn },
  cAlert: { color: colors.alert },
  cMuted: { color: colors.textMuted },
  cPrimary: { color: colors.textPrimary },
  cBlue: { color: colors.brandBlue },

  // Food list
  foodRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  foodDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok, marginTop: 5 },
  foodName: { fontSize: 14, fontWeight: '600', color: colors.textPrimary },
  foodMeta: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  foodSub: { fontSize: 11, color: colors.textFaint, marginTop: 2 },
  foodDel: { fontSize: 14, color: colors.textFaint, paddingLeft: 8 },

  // Footer CTA
  footerFade: { position: 'absolute', top: -28, left: 0, right: 0, height: 28, backgroundColor: '#0A0C10', opacity: 0.85 },
  footerWrap: { paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#0A0C10' },
  cta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    height: 52, borderRadius: 16, backgroundColor: '#E2231A',
    shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 }, elevation: 6,
  },
  ctaPlus: { fontSize: 22, color: '#fff', fontWeight: '400' },
  ctaText: { fontSize: 16, color: '#fff', fontWeight: '700' },
});
