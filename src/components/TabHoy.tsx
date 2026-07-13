import React, { useState, useCallback } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet,
  Modal, TextInput, FlatList, KeyboardAvoidingView, Platform, ActivityIndicator, RefreshControl,
} from 'react-native';
import { Colors, Fonts } from '../../constants/colors';
import { searchFoods, calcMacros } from '../data/foods';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { useFoodLog } from '../hooks/useFoodLog';
import { useAppStorage } from '../hooks/useAppStorage';
import { useAiCache } from '../hooks/useAiCache';
import { useSharedFoods } from '../hooks/useSharedFoods';
import { useFoodFavorites, FavItem } from '../hooks/useFoodFavorites';
import { useWearableMetrics } from '../hooks/useWearableMetrics';
import { SUPABASE_ANON, supabase, SUPABASE_URL } from '../lib/supabaseClient';

// Colores dinámicos según objetivo
function ingColor(pct: number, goal: string): string {
  if (goal === 'deficit') return pct < 100 ? Colors.eat : Colors.error;
  if (goal === 'super')   return pct >= 100 ? Colors.eat : Colors.burn;
  return pct >= 90 && pct <= 110 ? Colors.eat : pct > 110 ? Colors.error : Colors.burn;
}

function protColor(pct: number): string {
  if (pct >= 80) return Colors.eat;
  if (pct >= 60) return Colors.burn;
  return Colors.error;
}


export default function TabHoy() {
  const { status: whoopStatus } = useWhoopAuth();
  const { profile } = useAppStorage();
  const { metrics: whoop, loading: loadingWhoop, refreshing, lastUpdated, needsReconnect: whoopNeedsReconnect, cycleDateKey, refresh: onRefresh } = useWearableMetrics();

  const { foods, addFood: addFoodLog, removeFood, getUserFoods, addFoodToHistory } = useFoodLog(cycleDateKey);
  const { search: searchShared, contribute: contributeFood } = useSharedFoods();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const goal        = profile?.goal      ?? 'deficit';
  const weight      = parseFloat(profile?.weight  ?? '75');
  const proteinPerKg = parseFloat(profile?.protKg ?? '2');

  // Modals
  const [searchVisible, setSearchVisible] = useState(false);
  const [manualVisible, setManualVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // "Armando comida" — carrito temporal antes de registrar
  const [buildingMeal, setBuildingMeal] = useState<FavItem[]>([]);
  const [buildingMealName, setBuildingMealName] = useState<string | null>(null);
  const [showFavSaveInput, setShowFavSaveInput] = useState(false);
  const [favSaveName, setFavSaveName] = useState('');

  // Manual form
  const [mName, setMName]       = useState('');
  const [mKcal, setMKcal]       = useState('');
  const [mProt, setMProt]       = useState('');
  const [mCarb, setMCarb]       = useState('');
  const [mFat, setMFat]         = useState('');
  const [mGr, setMGr]           = useState('');
  const [mPorciones, setMPorc]  = useState('1');
  const [mErrors, setMErrors]   = useState<string[]>([]);

  // AI estimation
  const [aiLoading,   setAiLoading]   = useState(false);
  const [aiQuestions, setAiQuestions] = useState<{ label: string; id: string; options: string[] }[]>([]);
  const [aiAnswers,   setAiAnswers]   = useState<Record<string, string>>({});
  const { get: getCached, set: setCached } = useAiCache();
  const { favorites, addFavorite, removeFavorite } = useFoodFavorites();


  const fillFromEstimate = (est: { name: string; kcal: number; protein: number; carbs: number; fat: number; grams: number }) => {
    if (!mName) setMName(est.name);
    setMKcal(String(est.kcal));
    setMProt(String(est.protein));
    setMCarb(String(est.carbs));
    setMFat(String(est.fat));
    setMGr(String(est.grams));
    setAiQuestions([]);
    setAiAnswers({});
  };

  const estimarConIA = async () => {
    const nombre = mName.trim();
    if (!nombre) { setMErrors(['name']); return; }
    const cacheKey = nombre.toLowerCase();
    const cached = getCached(cacheKey);
    if (cached) { fillFromEstimate({ name: nombre, kcal: cached.kcal, protein: cached.prot, carbs: cached.carb, fat: cached.fat, grams: cached.grams }); return; }
    setAiLoading(true);
    setAiQuestions([]);
    setAiAnswers({});
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const authToken = session?.access_token || SUPABASE_ANON;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-estimate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`,
        },
        body: JSON.stringify({ food: nombre }),
      });
      if (!res.ok) { setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.needsClarification) {
        setAiQuestions(parsed.questions ?? []);
      } else if (parsed.estimate) {
        const est = parsed.estimate;
        setCached(cacheKey, { kcal: est.kcal, prot: est.protein, carb: est.carbs, fat: est.fat, grams: est.grams });
        contributeFood(est.name || nombre, est.kcal, est.protein, est.carbs, est.fat, est.grams);
        fillFromEstimate(est);
      }
    } catch { /* silently fail */ }
    finally { setAiLoading(false); }
  };

  const estimarConRespuestas = async () => {
    const nombre = mName.trim();
    const detalles = Object.entries(aiAnswers).map(([k, v]) => `${k}: ${v}`).join(', ');
    setAiLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const authToken = session?.access_token || SUPABASE_ANON;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-estimate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`,
        },
        body: JSON.stringify({ food: nombre, details: detalles }),
      });
      if (!res.ok) { setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.estimate) {
        const est = parsed.estimate;
        const cacheKey = `${nombre.toLowerCase()}|${detalles.toLowerCase()}`;
        setCached(cacheKey, { kcal: est.kcal, prot: est.protein, carb: est.carbs, fat: est.fat, grams: est.grams });
        contributeFood(est.name || nombre, est.kcal, est.protein, est.carbs, est.fat, est.grams);
        fillFromEstimate(est);
      }
    } catch { /* silently fail */ }
    finally { setAiLoading(false); }
  };

  const allAnswered = aiQuestions.length > 0 && aiQuestions.every(q => aiAnswers[q.id]);

  // Derived
  const totalIng  = foods.reduce((s, f) => s + f.kcal, 0);
  const totalProt = foods.reduce((s, f) => s + f.prot, 0);
  const balance   = totalIng - whoop.kcalBurned;
  const ingPct    = whoop.kcalBurned > 0 ? Math.round(totalIng / whoop.kcalBurned * 100) : 0;
  const protGoal  = Math.round(weight * proteinPerKg);
  const protPct   = protGoal > 0 ? Math.round(totalProt / protGoal * 100) : 0;

  const iColor = ingColor(ingPct, goal);
  const pColor = protColor(protPct);

  const balanceLabel = ingPct < 90 ? 'DÉFICIT' : ingPct <= 110 ? 'MANTENCIÓN' : 'SUPERÁVIT';

  // Color y alerta según objetivo
  function getBalanceStatus(): { color: string; alert: string | null } {
    if (goal === 'deficit') {
      if (ingPct < 90)  return { color: Colors.eat,     alert: null };
      if (ingPct <= 100) return { color: Colors.burn,   alert: `+${(totalIng - whoop.kcalBurned).toLocaleString()} kcal sobre tu objetivo de déficit` };
      return { color: Colors.error, alert: `+${(totalIng - whoop.kcalBurned).toLocaleString()} kcal — superando tu objetivo de déficit` };
    }
    if (goal === 'super') {
      if (ingPct >= 100) return { color: Colors.eat,    alert: null };
      const needed = whoop.kcalBurned - totalIng;
      return { color: Colors.burn, alert: needed > 0 ? `Necesitas +${needed.toLocaleString()} kcal para tu objetivo de superávit` : null };
    }
    // manten
    if (ingPct >= 90 && ingPct <= 110) return { color: Colors.eat, alert: null };
    if (ingPct < 90) {
      const needed = Math.round(whoop.kcalBurned * 0.9) - totalIng;
      return { color: Colors.burn, alert: `Necesitas +${needed.toLocaleString()} kcal para mantención` };
    }
    const excess = totalIng - Math.round(whoop.kcalBurned * 1.1);
    return { color: Colors.error, alert: `+${excess.toLocaleString()} kcal sobre tu objetivo de mantención` };
  }
  const { color: balanceColor, alert: balanceAlert } = getBalanceStatus();

  // — Search filtered (historial personal + base compartida) —
  const userFoods = getUserFoods();
  const filtered = (() => {
    const q = searchQuery.toLowerCase();
    if (!q) return [];

    // 1. Historial personal del usuario
    const personal = userFoods
      .filter(f => f.name.toLowerCase().includes(q))
      .map(f => ({ name: f.name, kcal: f.kcal, prot: f.prot, carb: f.carb, fat: f.fat, gr: f.gr, source: 'personal' as const }));

    const personalNames = new Set(personal.map(f => f.name.toLowerCase()));

    // 2. Base compartida (crowdsourced, usage_count >= 2)
    const shared = searchShared(q)
      .filter(f => !personalNames.has(f.name.toLowerCase()))
      .map(f => ({ name: f.name, kcal: f.kcal, prot: f.prot, carb: f.carb, fat: f.fat, gr: f.gr, source: 'shared' as const }));

    return [...personal, ...shared];
  })();

  const addFood = useCallback((name: string, kcal: number, prot: number, carb: number, fat: number, gr: number, subItems?: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[]) => {
    addFoodLog(name, kcal, prot, carb, fat, gr, subItems);
  }, [addFoodLog]);

  const toggleExpand = (id: string) => {
    setExpandedId(prev => prev === id ? null : id);
  };

  // Manual save
  const saveManual = () => {
    const errors: string[] = [];
    if (!mName.trim())          errors.push('name');
    if (!mKcal || isNaN(+mKcal)) errors.push('kcal');
    if (!mProt || isNaN(+mProt)) errors.push('prot');
    if (!mCarb || isNaN(+mCarb)) errors.push('carb');
    if (!mFat  || isNaN(+mFat))  errors.push('fat');
    if (!mGr   || isNaN(+mGr))   errors.push('gr');
    setMErrors(errors);
    if (errors.length) return;

    const p = parseFloat(mPorciones) || 1;
    const name = mName.trim();
    const kcal = Math.round(+mKcal * p);
    const prot = Math.round(+mProt * p);
    const carb = Math.round(+mCarb * p);
    const fat = Math.round(+mFat * p);
    const gr = Math.round(+mGr * p);

    addFood(name, kcal, prot, carb, fat, gr);
    // Persistir en historial personal para que sea buscable siempre
    addFoodToHistory(name, kcal, prot, carb, fat, gr);
    // Contribuir a base compartida
    contributeFood(name, kcal, prot, carb, fat, gr);

    setManualVisible(false);
    setMName(''); setMKcal(''); setMProt(''); setMCarb('');
    setMFat(''); setMGr(''); setMPorc('1'); setMErrors([]);
    setAiQuestions([]); setAiAnswers({});
  };

  const hasErr = (f: string) => mErrors.includes(f);

  // Preview
  const prevKcal = mKcal ? Math.round(+mKcal * (+mPorciones || 1)) : 0;
  const prevProt = mProt ? Math.round(+mProt * (+mPorciones || 1)) : 0;
  const prevCarb = mCarb ? Math.round(+mCarb * (+mPorciones || 1)) : 0;
  const prevFat  = mFat  ? Math.round(+mFat  * (+mPorciones || 1)) : 0;

  return (
    <View style={s.container}>
      <ScrollView
        style={s.scroll}
        contentContainerStyle={s.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.brand} />
        }
      >
        {lastUpdated && !loadingWhoop && (
          <Text style={s.updatedAt}>
            Actualizado {Math.round((Date.now() - lastUpdated.getTime()) / 60000) === 0
              ? 'ahora'
              : `hace ${Math.round((Date.now() - lastUpdated.getTime()) / 60000)} min`}
          </Text>
        )}

        {/* — Banner reconexión Whoop — */}
        {(whoopNeedsReconnect || whoopStatus === 'error') && (
          <View style={{ backgroundColor: Colors.burn + '20', borderWidth: 1, borderColor: Colors.burn + '60', borderRadius: 12, padding: 14, marginBottom: 12 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: Colors.burn, marginBottom: 4 }}>⚠ Conexión con Whoop expirada</Text>
            <Text style={{ fontSize: 12, color: Colors.t2, lineHeight: 18 }}>
              Tu Client ID o tokens cambiaron. Ve a ⚙ Configuración → "Reconectar Whoop" para volver a conectar con tus credenciales actuales.
            </Text>
          </View>
        )}

        {/* — Recovery / Sleep / Strain — */}
        {loadingWhoop ? (
          <View style={[s.card, { alignItems: 'center', paddingVertical: 20 }]}>
            <ActivityIndicator color={Colors.metrics} />
            <Text style={{ fontSize: 11, color: Colors.t2, marginTop: 8 }}>Cargando datos Whoop...</Text>
          </View>
        ) : (
          <View style={s.row3}>
            <MetricCard label="Recovery" value={whoop.recovery ? `${whoop.recovery}%` : '—'} color={Colors.metrics} />
            <MetricCard label="Sueño"    value={whoop.sleep    ? `${whoop.sleep}%`    : '—'} color={Colors.metrics} />
            <MetricCard label="Strain"   value={whoop.strain   ? `${whoop.strain}`    : '—'} color={Colors.metrics} />
          </View>
        )}

        {/* — Kcal quemadas — */}
        <View style={s.card}>
          <Text style={s.lbl}>KCAL QUEMADAS</Text>
          <View style={s.rowBetween}>
            <Text style={[s.bigNum, { color: Colors.burn }]}>{whoop.kcalBurned.toLocaleString()}</Text>
            <View style={s.badge}>
              <Text style={s.badgeText}>vía Whoop</Text>
            </View>
          </View>
        </View>

        {/* — Ingeridas / Proteína — */}
        <View style={s.row2}>
          <View style={[s.card, { flex: 1 }]}>
            <Text style={s.lbl}>KCAL INGERIDAS</Text>
            <Text style={[s.bigNum, { color: iColor }]}>{totalIng.toLocaleString()}</Text>
            <Text style={[s.subLabel, { color: iColor }]}>{ingPct}%</Text>
          </View>
          <View style={[s.card, { flex: 1 }]}>
            <Text style={s.lbl}>PROTEÍNA INGERIDA</Text>
            <Text style={[s.bigNum, { color: pColor }]}>{totalProt}g</Text>
            <Text style={[s.subLabel, { color: pColor }]}>{protPct}% de {protGoal}g</Text>
          </View>
        </View>

        {/* — Balance calórico — */}
        <View style={s.card}>
          <Text style={s.lbl}>BALANCE CALÓRICO · QUEMADAS VS INGERIDAS</Text>
          <Text style={[s.balNum, { color: balanceColor }]}>
            {balance < 0 ? '−' : '+'}{Math.abs(balance).toLocaleString()} kcal
          </Text>
          <View style={[s.statusChip, { backgroundColor: balanceColor + '22', borderColor: balanceColor + '55' }]}>
            <Text style={[s.statusText, { color: balanceColor }]}>{balanceLabel}</Text>
          </View>
          <View style={s.barTrack}>
            <View style={[s.barFill, {
              width: `${Math.min(ingPct, 130)}%`,
              backgroundColor: balanceColor,
            }]} />
          </View>
          <Text style={[s.barHint, { color: Colors.t2 }]}>
            {totalIng.toLocaleString()} ing. · {whoop.kcalBurned.toLocaleString()} gast.
          </Text>
          {balanceAlert && whoop.kcalBurned > 0 && (
            <View style={[s.alertRow, { backgroundColor: balanceColor + '14', borderColor: balanceColor + '40' }]}>
              <Text style={[s.alertText, { color: balanceColor }]}>⚠ {balanceAlert}</Text>
            </View>
          )}
        </View>

        {/* — Registro de comidas — */}
        <TouchableOpacity style={s.searchBar} onPress={() => setSearchVisible(true)}>
          <Text style={s.searchIcon}>🔍</Text>
          <Text style={s.searchPlaceholder}>+ Registrar comida...</Text>
        </TouchableOpacity>

        {/* Estado vacío — primera comida del día */}
        {foods.length === 0 && (
          <View style={s.emptyState}>
            <Text style={s.emptyIcon}>🍽</Text>
            <Text style={s.emptyTitle}>Registra tu primera comida</Text>
            <Text style={s.emptySub}>Toca la barra de arriba para buscar o estimar con IA</Text>
          </View>
        )}

        {foods.map(food => (
          <TouchableOpacity key={food.id} style={s.foodRow} onPress={() => toggleExpand(food.id)} activeOpacity={0.7}>
            <View style={s.rowBetween}>
              <Text style={s.foodName}>{food.name}</Text>
              <View style={s.rowCenter}>
                <Text style={s.foodKcal}>{food.kcal} kcal</Text>
                <TouchableOpacity
                  onPress={() => removeFood(food.id)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={s.foodDel}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>
            {expandedId === food.id && (
              <View>
                <View style={s.macroRow}>
                  <Text style={s.macroText}>P <Text style={s.macroVal}>{food.prot}g</Text></Text>
                  <Text style={s.macroText}>C <Text style={s.macroVal}>{food.carb}g</Text></Text>
                  <Text style={s.macroText}>G <Text style={s.macroVal}>{food.fat}g</Text></Text>
                </View>
                {food.subItems && food.subItems.length > 0 && (
                  <View style={{ marginTop: 6, paddingTop: 6, borderTopWidth: 1, borderTopColor: Colors.ibr }}>
                    {food.subItems.map((sub, idx) => (
                      <View key={idx} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
                        <Text style={{ fontSize: 11, color: Colors.t2 }}>• {sub.name}</Text>
                        <Text style={{ fontSize: 10, color: Colors.t3 }}>{sub.kcal} kcal · {sub.prot}g P</Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            )}
          </TouchableOpacity>
        ))}

        <View style={{ height: 24 }} />
      </ScrollView>

      {/* ===== MODAL BÚSQUEDA + ARMANDO COMIDA ===== */}
      <Modal visible={searchVisible} animationType="slide" transparent>
        <View style={s.modalOverlay}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.modalSheet}>
            <View style={s.modalHeader}>
              <Text style={s.modalTitle}>Registrar comida</Text>
              <TouchableOpacity onPress={() => { setSearchVisible(false); setSearchQuery(''); setBuildingMeal([]); setBuildingMealName(null); setShowFavSaveInput(false); }}>
                <Text style={s.modalClose}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Buscador SIEMPRE visible arriba */}
            <TextInput
              style={s.searchInput}
              placeholder="Buscar alimento..."
              placeholderTextColor={Colors.t3}
              value={searchQuery}
              onChangeText={setSearchQuery}
              autoFocus
            />

            {/* Área scrollable: favoritos, resultados */}
            <ScrollView style={{ flex: 1, maxHeight: 280 }} keyboardShouldPersistTaps="handled">
              {/* Favoritos guardados — agregan directo al día */}
              {!searchQuery && favorites.length > 0 && (
                <View style={s.suggestionsWrap}>
                  <Text style={s.suggestionsTitle}>⭐ FAVORITOS</Text>
                  {favorites.map(fav => {
                    const totalKcal = fav.items.reduce((sum, i) => sum + i.kcal, 0);
                    return (
                      <View key={fav.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 }}>
                        <TouchableOpacity
                          style={{ flex: 1 }}
                          onPress={() => {
                            const totalProt = fav.items.reduce((s, i) => s + i.prot, 0);
                            const totalCarb = fav.items.reduce((s, i) => s + i.carb, 0);
                            const totalFat = fav.items.reduce((s, i) => s + i.fat, 0);
                            const totalGr = fav.items.reduce((s, i) => s + i.gr, 0);
                            addFood(fav.name, totalKcal, totalProt, totalCarb, totalFat, totalGr, fav.items);
                            setSearchVisible(false);
                            setSearchQuery('');
                          }}
                        >
                          <Text style={{ fontSize: 13, color: Colors.t1, fontWeight: '500' }}>{fav.name}</Text>
                          <Text style={{ fontSize: 10, color: Colors.t3 }}>{fav.items.length} items · {totalKcal} kcal</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => removeFavorite(fav.id)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
                          <Text style={{ fontSize: 12, color: Colors.t3 }}>✕</Text>
                        </TouchableOpacity>
                      </View>
                    );
                  })}
                </View>
              )}

              {/* Resultados de búsqueda */}
              {filtered.map((item, i) => (
                <TouchableOpacity
                  key={`${item.source}-${item.name}-${i}`}
                  style={s.foodOption}
                  onPress={() => {
                    if (buildingMeal.length > 0 || buildingMealName !== null) {
                      // Modo armar comida activo → agregar al carrito
                      setBuildingMeal(prev => [...prev, { name: item.name, kcal: item.kcal, prot: item.prot, carb: item.carb, fat: item.fat, gr: item.gr }]);
                    } else {
                      // Modo normal → agregar directo al día
                      addFood(item.name, item.kcal, item.prot, item.carb, item.fat, item.gr);
                      addFoodToHistory(item.name, item.kcal, item.prot, item.carb, item.fat, item.gr);
                      setSearchVisible(false);
                      setSearchQuery('');
                    }
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    {item.source === 'personal' && <Text style={{ fontSize: 10, color: Colors.brand }}>⭐</Text>}
                    {item.source === 'shared' && <Text style={{ fontSize: 10, color: Colors.metrics }}>🌐</Text>}
                    <Text style={s.foodOptName}>{item.name}</Text>
                  </View>
                  <Text style={s.foodOptKcal}>{item.kcal} kcal</Text>
                </TouchableOpacity>
              ))}

              {/* Estado vacío */}
              {buildingMeal.length === 0 && !searchQuery && favorites.length === 0 && (
                <View style={{ alignItems: 'center', paddingVertical: 20 }}>
                  <Text style={{ fontSize: 24, marginBottom: 6 }}>🍽</Text>
                  <Text style={{ fontSize: 12, color: Colors.t2 }}>Busca alimentos y arma tu comida</Text>
                </View>
              )}
            </ScrollView>

            {/* — ARMANDO COMIDA (visible cuando hay items en el carrito) — */}
            {buildingMeal.length > 0 && (
              <View style={{ backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.eat + '40', borderRadius: 12, padding: 10, marginTop: 8 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text style={{ fontSize: 10, fontWeight: '600', color: Colors.t2, textTransform: 'uppercase', letterSpacing: 0.5, fontFamily: Fonts.mono }}>
                    Armando comida · {buildingMeal.reduce((sum, i) => sum + i.kcal, 0)} kcal
                  </Text>
                  <TouchableOpacity onPress={() => { setBuildingMeal([]); setBuildingMealName(null); }}>
                    <Text style={{ fontSize: 10, color: Colors.t3 }}>Borrar</Text>
                  </TouchableOpacity>
                </View>
                {buildingMeal.map((item, i) => (
                  <View key={i} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 3 }}>
                    <Text style={{ fontSize: 11, color: Colors.t1, flex: 1 }} numberOfLines={1}>{item.name}</Text>
                    <Text style={{ fontSize: 10, color: Colors.t3, marginRight: 6 }}>{item.kcal}</Text>
                    <TouchableOpacity onPress={() => setBuildingMeal(prev => prev.filter((_, idx) => idx !== i))} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}>
                      <Text style={{ fontSize: 11, color: Colors.error }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}
                {/* Guardar como favorito + agregar al día */}
                {showFavSaveInput ? (
                  <View style={{ flexDirection: 'row', gap: 6, marginTop: 8, borderTopWidth: 1, borderTopColor: Colors.ibr, paddingTop: 8 }}>
                    <TextInput
                      style={{ flex: 1, backgroundColor: Colors.cb, borderWidth: 1, borderColor: Colors.ibr, borderRadius: 8, color: Colors.t1, fontSize: 11, paddingHorizontal: 8, paddingVertical: 5 }}
                      placeholder="Nombre (ej: Desayuno)"
                      placeholderTextColor={Colors.t3}
                      value={favSaveName}
                      onChangeText={setFavSaveName}
                      autoFocus
                    />
                    <TouchableOpacity
                      style={{ backgroundColor: Colors.eat, borderRadius: 8, paddingHorizontal: 10, justifyContent: 'center', opacity: favSaveName.trim() ? 1 : 0.5 }}
                      onPress={() => {
                        if (!favSaveName.trim()) return;
                        const name = favSaveName.trim();
                        // Guardar como favorito
                        addFavorite(name, buildingMeal);
                        // Agregar al día como combo
                        const totalKcal = buildingMeal.reduce((s, i) => s + i.kcal, 0);
                        const totalProt = buildingMeal.reduce((s, i) => s + i.prot, 0);
                        const totalCarb = buildingMeal.reduce((s, i) => s + i.carb, 0);
                        const totalFat = buildingMeal.reduce((s, i) => s + i.fat, 0);
                        const totalGr = buildingMeal.reduce((s, i) => s + i.gr, 0);
                        addFood(name, totalKcal, totalProt, totalCarb, totalFat, totalGr, buildingMeal);
                        // Limpiar y cerrar
                        setBuildingMeal([]);
                        setBuildingMealName(null);
                        setFavSaveName('');
                        setShowFavSaveInput(false);
                        setSearchVisible(false);
                        setSearchQuery('');
                      }}
                    >
                      <Text style={{ color: '#fff', fontSize: 11, fontWeight: '600' }}>Guardar y agregar</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={() => setShowFavSaveInput(false)} style={{ justifyContent: 'center' }}>
                      <Text style={{ color: Colors.t3, fontSize: 11 }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={{ backgroundColor: Colors.eat, borderRadius: 10, paddingVertical: 9, alignItems: 'center', marginTop: 8 }}
                    onPress={() => setShowFavSaveInput(true)}
                  >
                    <Text style={{ fontSize: 12, color: '#fff', fontWeight: '700' }}>⭐ Guardar favorito y agregar al día</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Botón para activar/desactivar modo "Armar comida" */}
            {buildingMeal.length === 0 && (
              <TouchableOpacity
                style={{ borderWidth: 1, borderColor: buildingMealName !== null ? Colors.eat : Colors.ibr, borderRadius: 10, paddingVertical: 9, alignItems: 'center', marginTop: 8, backgroundColor: buildingMealName !== null ? Colors.eat + '15' : 'transparent' }}
                onPress={() => setBuildingMealName(buildingMealName !== null ? null : '')}
              >
                <Text style={{ fontSize: 12, color: buildingMealName !== null ? Colors.eat : Colors.t2, fontWeight: buildingMealName !== null ? '600' : '400' }}>
                  {buildingMealName !== null ? '🍽 Armando comida · toca alimentos para agregar' : '🍽 Armar comida'}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={s.manualBtn}
              onPress={() => { setSearchVisible(false); setSearchQuery(''); setManualVisible(true); }}
            >
              <Text style={s.manualBtnText}>+ Agregar manualmente</Text>
            </TouchableOpacity>
          </KeyboardAvoidingView>
        </View>
      </Modal>

      {/* ===== MODAL MANUAL ===== */}
      <Modal visible={manualVisible} animationType="slide" transparent>
        <View style={s.modalOverlay}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.modalSheet}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <View style={s.modalHeader}>
                <Text style={s.modalTitle}>Agregar manualmente</Text>
                <TouchableOpacity onPress={() => { setManualVisible(false); setAiQuestions([]); setAiAnswers({}); }}>
                  <Text style={s.modalClose}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* Nombre + botón Estimar */}
              <View style={mi.wrap}>
                <Text style={mi.label}>Nombre</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={[mi.input, { flex: 1 }, hasErr('name') && mi.inputError]}
                    value={mName}
                    onChangeText={(v) => { setMName(v); setAiQuestions([]); setAiAnswers({}); }}
                    placeholder="ej: Pollo con arroz"
                    placeholderTextColor={Colors.t3}
                    keyboardAppearance="dark"
                  />
                  <TouchableOpacity
                    onPress={estimarConIA}
                    disabled={aiLoading}
                    style={{
                      backgroundColor: Colors.brand + '22',
                      borderWidth: 1,
                      borderColor: Colors.brand + '55',
                      borderRadius: 10,
                      paddingHorizontal: 12,
                      justifyContent: 'center',
                      opacity: aiLoading ? 0.5 : 1,
                    }}
                  >
                    {aiLoading
                      ? <ActivityIndicator size="small" color={Colors.brand} />
                      : <Text style={{ fontSize: 13, color: Colors.brand, fontWeight: '600' }}>✨ Estimar</Text>
                    }
                  </TouchableOpacity>
                </View>
              </View>

              {/* Preguntas de clarificación */}
              {aiQuestions.length > 0 && (
                <View style={{ marginBottom: 12, gap: 10 }}>
                  {aiQuestions.map(q => (
                    <View key={q.id}>
                      <Text style={[mi.label, { marginBottom: 6 }]}>{q.label}</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {q.options.map(op => {
                          const selected = aiAnswers[q.id] === op;
                          return (
                            <TouchableOpacity
                              key={op}
                              onPress={() => setAiAnswers(prev => ({ ...prev, [q.id]: op }))}
                              style={{
                                paddingHorizontal: 12,
                                paddingVertical: 7,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: selected ? Colors.brand + '99' : Colors.ibr,
                                backgroundColor: selected ? Colors.brand + '22' : Colors.ib,
                              }}
                            >
                              <Text style={{ fontSize: 13, color: selected ? Colors.brand : Colors.t2, fontWeight: selected ? '600' : '400' }}>
                                {op}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  ))}
                  {allAnswered && (
                    <TouchableOpacity
                      onPress={estimarConRespuestas}
                      disabled={aiLoading}
                      style={{
                        backgroundColor: Colors.brand,
                        borderRadius: 10,
                        padding: 12,
                        alignItems: 'center',
                        opacity: aiLoading ? 0.6 : 1,
                      }}
                    >
                      {aiLoading
                        ? <ActivityIndicator size="small" color="#fff" />
                        : <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>Estimar ahora</Text>
                      }
                    </TouchableOpacity>
                  )}
                </View>
              )}

              <View style={s.row2gap}>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Calorías (kcal)" value={mKcal} onChangeText={setMKcal}
                    placeholder="ej: 350" keyboard="numeric" error={hasErr('kcal')} />
                </View>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Proteína (g)" value={mProt} onChangeText={setMProt}
                    placeholder="ej: 30" keyboard="numeric" error={hasErr('prot')} />
                </View>
              </View>

              <View style={s.row2gap}>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Carbos (g)" value={mCarb} onChangeText={setMCarb}
                    placeholder="ej: 45" keyboard="numeric" error={hasErr('carb')} />
                </View>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Grasa (g)" value={mFat} onChangeText={setMFat}
                    placeholder="ej: 8" keyboard="numeric" error={hasErr('fat')} />
                </View>
              </View>

              <View style={s.row2gap}>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Gramos / porción" value={mGr} onChangeText={setMGr}
                    placeholder="ej: 200" keyboard="numeric" error={hasErr('gr')} />
                </View>
                <View style={{ flex: 1 }}>
                  <ManualInput label="Nº porciones" value={mPorciones} onChangeText={setMPorc}
                    placeholder="1" keyboard="numeric" />
                </View>
              </View>

              {/* Preview */}
              {(mName || mKcal) ? (
                <View style={s.preview}>
                  <Text style={s.previewName}>{mName || '—'}</Text>
                  <Text style={[s.previewKcal, { color: Colors.eat }]}>{prevKcal} kcal</Text>
                  <View style={s.previewMacros}>
                    <Text style={s.macroText}>P <Text style={s.macroVal}>{prevProt}g</Text></Text>
                    <Text style={s.macroText}>C <Text style={s.macroVal}>{prevCarb}g</Text></Text>
                    <Text style={s.macroText}>G <Text style={s.macroVal}>{prevFat}g</Text></Text>
                  </View>
                </View>
              ) : null}

              {mErrors.length > 0 && (
                <Text style={s.errorMsg}>Completa todos los campos obligatorios</Text>
              )}

              <TouchableOpacity style={s.primaryBtn} onPress={saveManual}>
                <Text style={s.primaryBtnText}>Agregar alimento</Text>
              </TouchableOpacity>

              <View style={{ height: 20 }} />
            </ScrollView>
          </KeyboardAvoidingView>
        </View>
      </Modal>

    </View>
  );
}

// — Sub-component: MetricCard —
function MetricCard({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={[mc.card, { borderColor: color + '40' }]}>
      <Text style={[mc.value, { color }]}>{value}</Text>
      <Text style={mc.label}>{label}</Text>
    </View>
  );
}

// — Sub-component: ManualInput —
function ManualInput({ label, value, onChangeText, placeholder, keyboard, error }: {
  label: string; value: string; onChangeText: (v: string) => void;
  placeholder?: string; keyboard?: any; error?: boolean;
}) {
  return (
    <View style={mi.wrap}>
      <Text style={mi.label}>{label}</Text>
      <TextInput
        style={[mi.input, error && mi.inputError]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={Colors.t3}
        keyboardType={keyboard || 'default'}
        keyboardAppearance="dark"
      />
    </View>
  );
}

// — Styles —
const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bg },
  scroll: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, gap: 8 },

  updatedAt: { fontSize: 10, color: Colors.t3, textAlign: 'right', marginBottom: 4, fontFamily: Fonts.mono },
  row3: { flexDirection: 'row', gap: 8 },
  row2: { flexDirection: 'row', gap: 8 },
  row2gap: { flexDirection: 'row', gap: 8, marginBottom: 0 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowCenter: { flexDirection: 'row', alignItems: 'center', gap: 10 },

  card: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 14,
    padding: 12,
  },
  lbl: {
    fontSize: 9,
    letterSpacing: 0.1,
    textTransform: 'uppercase',
    color: Colors.t2,
    fontFamily: Fonts.mono,
    marginBottom: 4,
  },
  bigNum: {
    fontSize: 28,
    fontWeight: '700',
    color: Colors.t1,
    lineHeight: 32,
  },
  subLabel: {
    fontSize: 11,
    marginTop: 2,
    color: Colors.t2,
  },
  balNum: {
    fontSize: 32,
    fontWeight: '700',
    marginTop: 4,
    marginBottom: 8,
  },
  statusChip: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 10,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.08,
    fontFamily: Fonts.mono,
  },
  barTrack: {
    height: 6,
    backgroundColor: Colors.cbr,
    borderRadius: 3,
    overflow: 'hidden',
    marginBottom: 6,
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  alertRow: { borderWidth: 1, borderRadius: 8, padding: 8, marginTop: 8 },
  alertText: { fontSize: 12, fontWeight: '600', lineHeight: 17 },
  barHint: {
    fontSize: 11,
    color: Colors.t2,
  },
  badge: {
    backgroundColor: Colors.metrics + '1A',
    borderWidth: 1,
    borderColor: Colors.metrics + '33',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeText: {
    fontSize: 11,
    color: Colors.metrics,
  },

  // Search bar
  searchBar: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 12,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchIcon: { fontSize: 14 },
  searchPlaceholder: { fontSize: 13, color: Colors.t3 },

  // Empty state
  emptyState: {
    alignItems: 'center', paddingVertical: 24, gap: 6,
    backgroundColor: Colors.ib, borderWidth: 1, borderColor: Colors.ibr,
    borderRadius: 14, borderStyle: 'dashed',
  },
  emptyIcon: { fontSize: 28 },
  emptyTitle: { fontSize: 14, fontWeight: '600', color: Colors.t2 },
  emptySub: { fontSize: 12, color: Colors.t3, textAlign: 'center', paddingHorizontal: 24 },

  // Search suggestions
  suggestionsWrap: { marginBottom: 8 },
  suggestionsTitle: {
    fontSize: 9, letterSpacing: 0.1, textTransform: 'uppercase',
    color: Colors.t3, fontFamily: Fonts.mono, marginBottom: 6,
  },
  suggestionsHint: { fontSize: 12, color: Colors.t3, paddingVertical: 12, textAlign: 'center' },

  // Food rows
  foodRow: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 10,
    padding: 10,
  },
  foodName: { fontSize: 13, color: Colors.t1, flex: 1 },
  foodKcal: { fontSize: 13, fontWeight: '600', color: Colors.eat },
  foodDel: { fontSize: 16, color: Colors.t3, paddingHorizontal: 4 },
  confirmDelBtn: { backgroundColor: Colors.error + '1A', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 },
  confirmDelText: { fontSize: 11, color: Colors.error, fontWeight: '600' },
  macroRow: {
    flexDirection: 'row',
    gap: 14,
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: Colors.ibr,
  },
  macroText: { fontSize: 11, color: Colors.t2 },
  macroVal: { color: Colors.t1, fontWeight: '600' },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: Colors.cb,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    paddingBottom: 40,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: { fontSize: 16, fontWeight: '600', color: Colors.t1 },
  modalClose: { fontSize: 18, color: Colors.t2 },
  searchInput: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 12,
    color: Colors.t1,
    fontSize: 14,
    padding: 12,
    marginBottom: 12,
  },
  foodOption: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 10,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  foodOptName: { fontSize: 13, color: Colors.t1, flex: 1 },
  foodOptKcal: { fontSize: 13, fontWeight: '600', color: Colors.eat },
  manualBtn: {
    marginTop: 12,
    padding: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 10,
  },
  manualBtnText: { fontSize: 13, color: Colors.t2 },

  // Manual form
  preview: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 12,
    padding: 12,
    marginBottom: 12,
    marginTop: 4,
  },
  previewName: { fontSize: 14, fontWeight: '600', color: Colors.t1, marginBottom: 2 },
  previewKcal: { fontSize: 20, fontWeight: '700', marginBottom: 6 },
  previewMacros: { flexDirection: 'row', gap: 12 },
  errorMsg: { fontSize: 12, color: Colors.error, marginBottom: 10 },
  primaryBtn: {
    backgroundColor: Colors.brand,
    borderRadius: 14,
    padding: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  primaryBtnText: { color: Colors.white, fontSize: 15, fontWeight: '700' },
});

const mc = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: Colors.metrics + '0A',
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    alignItems: 'flex-start',
  },
  value: { fontSize: 22, fontWeight: '700', lineHeight: 26 },
  label: { fontSize: 9, color: Colors.t3, marginTop: 3, textTransform: 'uppercase', letterSpacing: 0.08 },
});

const mi = StyleSheet.create({
  wrap: { marginBottom: 10 },
  label: {
    fontSize: 10,
    textTransform: 'uppercase',
    letterSpacing: 0.1,
    color: Colors.t2,
    marginBottom: 4,
    fontFamily: Fonts.mono,
  },
  input: {
    backgroundColor: Colors.ib,
    borderWidth: 1,
    borderColor: Colors.ibr,
    borderRadius: 10,
    color: Colors.t1,
    fontSize: 14,
    padding: 11,
  },
  inputError: { borderColor: Colors.error },
});
