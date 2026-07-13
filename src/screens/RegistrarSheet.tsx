import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, ScrollView, Pressable, StyleSheet,
  Modal, ActivityIndicator, Platform, Keyboard,
} from 'react-native';
import Svg, { Circle, Line, G, Path, Polygon } from 'react-native-svg';
import { colors } from '../theme';
import { fmtNum } from '../utils/format';
import { useFoodFavorites, FavItem } from '../hooks/useFoodFavorites';
import { useSharedFoods } from '../hooks/useSharedFoods';
import { useAiCache } from '../hooks/useAiCache';
import { searchFoods, getPreparaciones, calcMacros, FoodSearchResult, FoodPreparacion } from '../data/foods';
import { SUPABASE_ANON, supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { trackEvent } from '../lib/analytics';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Props {
  visible: boolean;
  onClose: () => void;
  onAddFood: (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number, sub?: FavItem[], accumulate?: boolean) => void;
  onAddToHistory: (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => void;
  userFoodsExt: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[];
}

type AiQuestion = { label: string; id: string; options: string[]; default?: string };
type AiEstimate = { name: string; kcal: number; protein: number; carbs: number; fat: number; grams: number };
type TrayItem = { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number };

// ─── Constants ───────────────────────────────────────────────────────────────
const AMBER = '#E5A23B';
const UNDO_TIMEOUT = 3200;
const TRAY_LABELS = ['Desayuno', 'Almuerzo', 'Colación', 'Cena', 'Otro'] as const;

// ─── Helpers ─────────────────────────────────────────────────────────────────
function reorderByTime(items: FavItem[]): FavItem[] {
  const hour = new Date().getHours();
  if (hour < 5 || hour >= 11) return items;
  const bk = ['avena', 'café', 'huevo', 'yogur', 'fruta', 'pan', 'tostada', 'leche', 'cereal', 'granola', 'manzana', 'plátano'];
  const breakfast: FavItem[] = [], rest: FavItem[] = [];
  for (const it of items) {
    const l = it.name.toLowerCase();
    (bk.some(w => l.includes(w)) ? breakfast : rest).push(it);
  }
  return [...breakfast, ...rest];
}

function getLabelByHour(): typeof TRAY_LABELS[number] {
  const h = new Date().getHours();
  if (h >= 5 && h < 11) return 'Desayuno';
  if (h >= 11 && h < 15) return 'Almuerzo';
  if (h >= 15 && h < 20) return 'Colación';
  return 'Cena';
}

// ─── Component ───────────────────────────────────────────────────────────────
export function RegistrarSheet({ visible, onClose, onAddFood, onAddToHistory, userFoodsExt }: Props) {
  const { favorites, addFavorite, removeFavorite } = useFoodFavorites();
  const { search: searchShared, contribute: contributeFood } = useSharedFoods();
  const { get: getCached, set: setCached } = useAiCache();

  // ─── Core state ─────────────────────────────────────────────────────────────
  const [query, setQuery] = useState('');
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [customGrams, setCustomGrams] = useState('');

  // Step 2: Preparation selection
  const [selectedTipoSubtipo, setSelectedTipoSubtipo] = useState<{ tipo: string; subtipo: string } | null>(null);
  const [preparaciones, setPreparaciones] = useState<FoodPreparacion[]>([]);
  const [selectedPrep, setSelectedPrep] = useState<FoodPreparacion | null>(null);
  const [regAmount, setRegAmount] = useState('');

  // Bandeja (tray) state
  const [trayMode, setTrayMode] = useState(false);
  const [tray, setTray] = useState<TrayItem[]>([]);
  const [showTrayView, setShowTrayView] = useState(false);
  const [vaciarConfirm, setVaciarConfirm] = useState(false);
  const vaciarTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tray save accordion
  const [traySaveOpen, setTraySaveOpen] = useState(false);
  const [traySaveLabel, setTraySaveLabel] = useState<string>(getLabelByHour());
  const [traySaveCustom, setTraySaveCustom] = useState('');

  // AI state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiQuestions, setAiQuestions] = useState<AiQuestion[]>([]);
  const [aiAnswers, setAiAnswers] = useState<Record<string, string>>({});
  const [aiEstimate, setAiEstimate] = useState<AiEstimate | null>(null);
  const [aiAssumptions, setAiAssumptions] = useState('');
  const [showAdjust, setShowAdjust] = useState(false);
  const [aiError, setAiError] = useState(false);

  // Toast
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keyboard height (Android fix — Modal doesn't respect windowSoftInputMode)
  const [kbHeight, setKbHeight] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => setKbHeight(e.endCoordinates.height));
    const hideSub = Keyboard.addListener(hideEvent, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, []);

  // Undo (removed — closing sheet is sufficient feedback)

  // ─── Helpers ────────────────────────────────────────────────────────────────
  // Quick-add flash state
  const [quickFlash, setQuickFlash] = useState<'sugar' | 'oil' | null>(null);

  const handleQuickAdd = useCallback((type: 'sugar' | 'oil') => {
    const name = type === 'sugar' ? 'Azúcar' : 'Aceite de Oliva';
    const kcal = type === 'sugar' ? 20 : 44;
    const carb = type === 'sugar' ? 5 : 0;
    const fat = type === 'sugar' ? 0 : 5;

    if (trayMode) {
      // Accumulate in tray: if same name exists, sum values
      setTray(prev => {
        const idx = prev.findIndex(i => i.name === name);
        if (idx >= 0) {
          const updated = [...prev];
          updated[idx] = { ...updated[idx], kcal: updated[idx].kcal + kcal, carb: updated[idx].carb + carb, fat: updated[idx].fat + fat, gr: updated[idx].gr + 5 };
          return updated;
        }
        return [...prev, { name, kcal, prot: 0, carb, fat, gr: 5 }];
      });
    } else {
      onAddFood(name, kcal, 0, carb, fat, 5, undefined, true);
    }
    setQuickFlash(type);
    setTimeout(() => setQuickFlash(null), 600);
  }, [onAddFood, trayMode]);

  const showToast = useCallback((msg: string, duration = 1500) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), duration);
  }, []);

  const resetAI = useCallback(() => {
    setAiLoading(false); setAiQuestions([]); setAiAnswers({});
    setAiEstimate(null); setAiAssumptions(''); setShowAdjust(false); setAiError(false);
  }, []);

  const handleClose = useCallback(() => {
    setQuery(''); setExpandedIdx(null); setCustomGrams(''); resetAI();
    setShowTrayView(false);
    setTrayMode(false);
    setSelectedTipoSubtipo(null); setPreparaciones([]); setSelectedPrep(null); setRegAmount('');
    onClose();
  }, [onClose, resetAI]);

  // ─── Search (V2: Tipo-Subtipo pairs + user history) ──────────────────────────
  const dbResults: FoodSearchResult[] = query.trim().length >= 2 ? searchFoods(query) : [];
  const personalResults = query.trim() ? userFoodsExt.filter(f => f.name.toLowerCase().includes(query.toLowerCase().trim())).slice(0, 5) : [];

  const isFavorite = useCallback((name: string) => favorites.some(f => f.items.some(i => i.name.toLowerCase() === name.toLowerCase()) || f.name.toLowerCase() === name.toLowerCase()), [favorites]);

  // "Lo de siempre" — ALL favorites (use favorite name, aggregate macros)
  const loSiempre = reorderByTime(
    favorites.map(f => {
      const kcal = f.items.reduce((s, i) => s + i.kcal, 0);
      const prot = f.items.reduce((s, i) => s + i.prot, 0);
      const carb = f.items.reduce((s, i) => s + i.carb, 0);
      const fat = f.items.reduce((s, i) => s + i.fat, 0);
      const gr = f.items.reduce((s, i) => s + i.gr, 0);
      return { name: f.name, kcal, prot, carb, fat, gr };
    })
  );

  // ─── Add food (direct or tray) ──────────────────────────────────────────────
  const addItem = useCallback((name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => {
    // Sanitize: clamp to valid ranges
    const safeKcal = Math.max(0, Math.min(Math.round(kcal), 9999));
    const safeProt = Math.max(0, Math.min(Math.round(prot), 999));
    const safeCarb = Math.max(0, Math.min(Math.round(carb), 999));
    const safeFat = Math.max(0, Math.min(Math.round(fat), 999));
    const safeGr = Math.max(1, Math.min(Math.round(gr), 9999));

    if (trayMode) {
      setTray(prev => [...prev, { name, kcal: safeKcal, prot: safeProt, carb: safeCarb, fat: safeFat, gr: safeGr }]);
      trackEvent('food_added_to_tray', 'registrar', { name, kcal });
    } else {
      onAddFood(name, safeKcal, safeProt, safeCarb, safeFat, safeGr);
      onAddToHistory(name, safeKcal, safeProt, safeCarb, safeFat, safeGr);
      trackEvent('food_registered', 'registrar', { name, kcal: safeKcal, source: 'direct' });
      handleClose();
    }
  }, [trayMode, onAddFood, onAddToHistory, handleClose]);

  // Toggle favorite
  const toggleFav = useCallback((item: FavItem) => {
    const ex = favorites.find(f => f.items.length === 1 && f.items[0].name.toLowerCase() === item.name.toLowerCase());
    if (ex) removeFavorite(ex.id); else addFavorite(item.name, [item]);
  }, [favorites, addFavorite, removeFavorite]);

  // Refs to avoid stale closures in registerTray
  const traySaveOpenRef = useRef(traySaveOpen);
  const traySaveLabelRef = useRef(traySaveLabel);
  const traySaveCustomRef = useRef(traySaveCustom);
  traySaveOpenRef.current = traySaveOpen;
  traySaveLabelRef.current = traySaveLabel;
  traySaveCustomRef.current = traySaveCustom;

  // Register entire tray
  const registerTray = useCallback(async () => {
    if (tray.length === 0) return;
    const totalKcal = tray.reduce((s, i) => s + i.kcal, 0);
    const totalProt = tray.reduce((s, i) => s + i.prot, 0);
    const totalCarb = tray.reduce((s, i) => s + i.carb, 0);
    const totalFat = tray.reduce((s, i) => s + i.fat, 0);
    const totalGr = tray.reduce((s, i) => s + i.gr, 0);
    const shouldSave = traySaveOpenRef.current;
    const label = traySaveLabelRef.current;
    const custom = traySaveCustomRef.current;
    const comboName = shouldSave
      ? (label === 'Otro' ? custom.trim() || 'Comida' : label)
      : tray.map(i => i.name).join(' + ');
    // Save as favorite FIRST
    if (shouldSave) {
      await addFavorite(comboName, [...tray]);
    }
    onAddFood(comboName, totalKcal, totalProt, totalCarb, totalFat, totalGr, [...tray]);
    trackEvent('tray_registered', 'registrar', { name: comboName, items: tray.length, kcal: totalKcal, saved_favorite: shouldSave });
    // Reset
    setTray([]); setTrayMode(false); setShowTrayView(false);
    setTraySaveOpen(false); setTraySaveLabel(getLabelByHour()); setTraySaveCustom('');
    onClose();
    setQuery(''); setExpandedIdx(null); setCustomGrams(''); resetAI();
  }, [tray, onAddFood, addFavorite, onClose, resetAI]);

  // ─── AI handlers ────────────────────────────────────────────────────────────
  const handleEstimateAI = useCallback(async () => {
    const nombre = query.trim(); if (!nombre) return;
    const cached = getCached(nombre.toLowerCase());
    if (cached) { setAiEstimate({ name: nombre, kcal: cached.kcal, protein: cached.prot, carbs: cached.carb, fat: cached.fat, grams: cached.grams }); setAiAssumptions('Porción estándar'); return; }
    setAiLoading(true); setAiError(false); setAiEstimate(null); setAiQuestions([]); setAiAnswers({});
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const auth = session?.access_token || SUPABASE_ANON;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-estimate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth}` }, body: JSON.stringify({ food: nombre }) });
      if (!res.ok) { setAiError(true); setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.needsClarification) {
        const qs = (parsed.questions ?? []).slice(0, 4) as AiQuestion[];
        setAiQuestions(qs);
        const defs: Record<string, string> = {};
        for (const q of qs) { defs[q.id] = q.default || q.options?.[0] || ''; }
        setAiAnswers(defs);
      } else if (parsed.estimate) {
        const e = parsed.estimate;
        setCached(nombre.toLowerCase(), { kcal: e.kcal, prot: e.protein, carb: e.carbs, fat: e.fat, grams: e.grams });
        contributeFood(e.name || nombre, e.kcal, e.protein, e.carbs, e.fat, e.grams);
        setAiEstimate(e); setAiAssumptions('Porción estándar');
        trackEvent('ai_estimate_direct', 'registrar', { food: nombre });
      }
    } catch { setAiError(true); }
    setAiLoading(false);
  }, [query, getCached, setCached, contributeFood]);

  const handleAiSubmit = useCallback(async () => {
    const nombre = query.trim();
    const detalles = Object.entries(aiAnswers).map(([k, v]) => `${k}: ${v}`).join(', ');
    setAiLoading(true); setAiError(false);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const auth = session?.access_token || SUPABASE_ANON;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/ai-estimate`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${auth}` }, body: JSON.stringify({ food: nombre, details: detalles }) });
      if (!res.ok) { setAiError(true); setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.estimate) {
        const e = parsed.estimate;
        setCached(`${nombre.toLowerCase()}|${detalles.toLowerCase()}`, { kcal: e.kcal, prot: e.protein, carb: e.carbs, fat: e.fat, grams: e.grams });
        contributeFood(e.name || nombre, e.kcal, e.protein, e.carbs, e.fat, e.grams);
        setAiEstimate(e); setAiAssumptions(Object.values(aiAnswers).join(' · '));
      }
    } catch { setAiError(true); }
    setAiLoading(false);
  }, [query, aiAnswers, setCached, contributeFood]);

  const allQAnswered = aiQuestions.length > 0 && aiQuestions.every(q => aiAnswers[q.id]);
  const showAI = aiQuestions.length > 0 || aiEstimate !== null || aiError;
  const showPrep = selectedTipoSubtipo !== null && !selectedPrep && !showAI;
  const showRegister = selectedPrep !== null && !showAI;
  const showResults = query.trim().length > 0 && !showAI && !showPrep && !showRegister;
  const showHub = !query.trim() && !showAI && !showPrep && !showRegister;

  // ─── Tray totals ────────────────────────────────────────────────────────────
  const trayKcal = tray.reduce((s, i) => s + i.kcal, 0);
  const trayProt = tray.reduce((s, i) => s + i.prot, 0);

  if (!visible) return null;

  // ═══════════════════════════════════════════════════════════════════════════════
  // RENDER: Vista Bandeja
  // ═══════════════════════════════════════════════════════════════════════════════
  if (showTrayView) {
    return (
      <Modal visible={visible} animationType="slide" transparent>
        <View style={st.overlay}>
          <Pressable style={st.scrim} onPress={handleClose} />
          <View style={st.sheet}>
            <View style={st.handle} />
            {/* Header: ← Buscar | Bandeja | Vaciar */}
            <View style={st.trayHeader}>
              <Pressable style={st.trayBackBtn} onPress={() => setShowTrayView(false)}>
                <Svg width={10} height={10} viewBox="0 0 10 10"><Path d="M7 1L3 5L7 9" fill="none" stroke="#8A93A2" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                <Text style={st.trayBackText}>Buscar</Text>
              </Pressable>
              <Text style={st.trayTitle}>Bandeja</Text>
              <Pressable
                style={[st.trayVaciarBtn, vaciarConfirm && st.trayVaciarConfirm]}
                onPress={() => {
                  if (vaciarConfirm) {
                    setTray([]); setTrayMode(false); setShowTrayView(false); setVaciarConfirm(false);
                    showToast('Bandeja vaciada');
                  } else {
                    setVaciarConfirm(true);
                    if (vaciarTimer.current) clearTimeout(vaciarTimer.current);
                    vaciarTimer.current = setTimeout(() => setVaciarConfirm(false), 3000);
                  }
                }}
              >
                <Svg width={14} height={14} viewBox="0 0 14 14"><Path d="M2 4h10M5 4V3a1 1 0 011-1h2a1 1 0 011 1v1M4 4v8a1 1 0 001 1h4a1 1 0 001-1V4" fill="none" stroke={vaciarConfirm ? AMBER : '#565E6E'} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                <Text style={[st.trayVaciarText, vaciarConfirm && { color: AMBER }]}>{vaciarConfirm ? '¿Confirmar?' : 'Vaciar'}</Text>
              </Pressable>
            </View>

            {/* Items list */}
            <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false}>
              {tray.map((item, i) => (
                <View key={`t-${i}`} style={st.trayRow}>
                  <View style={st.trayDot} />
                  <View style={{ flex: 1 }}>
                    <Text style={st.trayItemName}>{item.name}</Text>
                    <Text style={st.trayItemMeta}>{fmtNum(item.gr)}g · {fmtNum(item.kcal)} kcal · {fmtNum(item.prot)}g prot</Text>
                  </View>
                  <Pressable style={st.trayRemoveBtn} onPress={() => setTray(prev => prev.filter((_, idx) => idx !== i))} hitSlop={6}>
                    <Text style={{ fontSize: 13, color: '#565E6E' }}>✕</Text>
                  </Pressable>
                </View>
              ))}

              {/* Total */}
              <View style={st.trayTotalRow}>
                <Text style={st.trayTotalLabel}>TOTAL</Text>
                <Text style={st.trayTotalVal}>{fmtNum(trayKcal)} kcal · <Text style={{ color: colors.ok }}>{fmtNum(trayProt)}g prot</Text></Text>
              </View>

              {/* Accordion: GUARDAR EN LO DE SIEMPRE */}
              <Pressable style={st.accordionHeader} onPress={() => { if (!traySaveOpen) { setTraySaveOpen(true); setTraySaveLabel(getLabelByHour()); } else { setTraySaveOpen(false); } }}>
                <Svg width={16} height={16} viewBox="0 0 24 24">
                  <Polygon points="12,2 15,9 22,9.5 17,14 18.5,21 12,17.5 5.5,21 7,14 2,9.5 9,9" fill={traySaveOpen ? AMBER : 'none'} stroke={traySaveOpen ? AMBER : '#565E6E'} strokeWidth={2} strokeLinejoin="round" />
                </Svg>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={st.accordionTitle}>GUARDAR EN LO DE SIEMPRE</Text>
                  <Text style={st.accordionSub}>{traySaveOpen ? (traySaveLabel === 'Otro' ? (traySaveCustom || 'Otro') : traySaveLabel) : 'Sin guardar'}</Text>
                </View>
                <Text style={{ color: '#565E6E', fontSize: 14 }}>{traySaveOpen ? '‹' : '›'}</Text>
              </Pressable>

              {traySaveOpen && (
                <View style={st.accordionBody}>
                  <View style={st.chipsWrap}>
                    {TRAY_LABELS.map(label => {
                      const sel = traySaveLabel === label;
                      return (
                        <Pressable key={label} style={[st.chip, sel && st.chipActive]} onPress={() => { setTraySaveLabel(label); if (label !== 'Otro') setTraySaveCustom(''); }}>
                          <Text style={[st.chipText, sel && st.chipTextActive]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {traySaveLabel === 'Otro' && (
                    <TextInput
                      style={st.accordionInput}
                      value={traySaveCustom}
                      onChangeText={setTraySaveCustom}
                      placeholder="Nombre del combo"
                      placeholderTextColor="#565E6E"
                    />
                  )}
                </View>
              )}
              <View style={{ height: 80 }} />
            </ScrollView>

            {/* CTA sticky */}
            <View style={st.trayCTA}>
              <Pressable style={st.primaryBtn} onPress={registerTray}>
                <Text style={st.primaryBtnText}>Registrar todo · {fmtNum(trayKcal)} kcal · {fmtNum(trayProt)}g</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // RENDER: Main sheet (Hub / Search / AI)
  // ═══════════════════════════════════════════════════════════════════════════════
  return (
    <Modal visible={visible} animationType="slide" transparent>
      <View style={st.overlay}>
        <Pressable style={st.scrim} onPress={handleClose} />
        <View style={st.sheet}>
          <View style={st.handle} />
          {/* Header: title + close (NO cart icon) */}
          <View style={st.header}>
            <Text style={st.title}>Registrar</Text>
            <Pressable style={st.closeBtn} onPress={handleClose} hitSlop={8}>
              <Text style={st.closeBtnX}>✕</Text>
            </Pressable>
          </View>
          {/* Search bar */}
          <View style={[st.searchRow, query.trim() ? st.searchFocused : null]}>
            <Svg width={16} height={16} viewBox="0 0 16 16">
              <Circle cx={7} cy={7} r={5} fill="none" stroke={query.trim() ? colors.brandBlue : '#565E6E'} strokeWidth={1.8} strokeLinecap="round" />
              <Line x1={10.8} y1={10.8} x2={14} y2={14} stroke={query.trim() ? colors.brandBlue : '#565E6E'} strokeWidth={1.8} strokeLinecap="round" />
            </Svg>
            <TextInput
              style={st.searchInput} value={query}
              onChangeText={(v) => { setQuery(v); setExpandedIdx(null); setCustomGrams(''); if (!v.trim()) resetAI(); }}
              placeholder="Buscar alimento o comida" placeholderTextColor="#565E6E" returnKeyType="search"
            />
            {query.length > 0 && (
              <Pressable onPress={() => { setQuery(''); setExpandedIdx(null); resetAI(); }} hitSlop={8}>
                <Text style={{ fontSize: 14, color: '#565E6E' }}>✕</Text>
              </Pressable>
            )}
          </View>

          {/* ═══ TRAY BAR (below search) ═══ */}
          {trayMode && tray.length > 0 && !showTrayView && (
            <Pressable style={st.trayBar} onPress={() => setShowTrayView(true)}>
              <View style={st.trayBadge}><Text style={st.trayBadgeText}>{tray.length}</Text></View>
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={st.trayBarTitle}>{tray.length} en bandeja</Text>
                <Text style={st.trayBarSub}>{fmtNum(trayKcal)} kcal · {fmtNum(trayProt)}g prot</Text>
              </View>
              <Text style={st.trayBarArrow}>Ver →</Text>
            </Pressable>
          )}

          {/* ═══ CAMINO 1: HUB ═══ */}
          {showHub && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* Quick-add: Azúcar + Aceite */}
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
                <Pressable
                  style={[st.quickCard, quickFlash === 'sugar' && st.quickCardFlash]}
                  onPress={() => handleQuickAdd('sugar')}
                >
                  <Text style={[st.quickTitle, quickFlash === 'sugar' && { color: colors.ok }]}>Azúcar 5g · <Text style={{ fontFamily: 'JetBrains Mono' }}>20 kcal</Text></Text>
                  <Text style={st.quickSub}>1 cuchara de té</Text>
                </Pressable>
                <Pressable
                  style={[st.quickCard, quickFlash === 'oil' && st.quickCardFlash]}
                  onPress={() => handleQuickAdd('oil')}
                >
                  <Text style={[st.quickTitle, quickFlash === 'oil' && { color: colors.ok }]}>Aceite 5ml · <Text style={{ fontFamily: 'JetBrains Mono' }}>44 kcal</Text></Text>
                  <Text style={st.quickSub}>1 cuchara de té</Text>
                </Pressable>
              </View>

              {loSiempre.length > 0 ? (
                <View>
                  <Text style={st.sectionLabel}>LO DE SIEMPRE</Text>
                  {loSiempre.map((item, idx) => {
                    const fav = favorites.find(f =>
                      (f.items.length === 1 && f.items[0].name.toLowerCase() === item.name.toLowerCase()) ||
                      f.name.toLowerCase() === item.name.toLowerCase()
                    );
                    const isCombo = fav && fav.items.length > 1;
                    const isExpanded = expandedIdx === idx;
                    const parts = item.name.split(' · ');
                    const displayName = parts.length >= 2 ? `${parts[0]} · ${parts[1]}` : item.name;
                    const prep = parts.length >= 3 ? parts[2] : null;
                    return (
                      <View key={`fav-${idx}`} style={{ borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}>
                        <View style={[st.row, { borderBottomWidth: 0 }]}>
                          <Pressable onPress={() => fav && removeFavorite(fav.id)} hitSlop={6}>
                            <Text style={[st.star, { color: AMBER }]}>★</Text>
                          </Pressable>
                          <Pressable style={st.rowContent} onPress={() => setExpandedIdx(isExpanded ? null : idx)}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={st.rowName}>{displayName}</Text>
                              <Text style={{ fontSize: 12, color: '#565E6E' }}>{isExpanded ? '▾' : '▸'}</Text>
                            </View>
                            {isCombo ? (
                              <Text style={st.rowMeta}>{fav!.items.length} alimentos · {fmtNum(item.kcal)} kcal · {fmtNum(item.prot)}g prot</Text>
                            ) : (
                              <Text style={st.rowMeta}>{fmtNum(item.gr)}g · {fmtNum(item.kcal)} kcal · {fmtNum(item.prot)}g prot</Text>
                            )}
                          </Pressable>
                          <Pressable style={trayMode ? st.addBtnOutline : st.addBtn} onPress={() => {
                            if (isCombo && fav) {
                              if (trayMode) {
                                fav.items.forEach(i => setTray(prev => [...prev, i]));
                              } else {
                                onAddFood(fav.name, item.kcal, item.prot, item.carb, item.fat, item.gr, fav.items);
                                onAddToHistory(fav.name, item.kcal, item.prot, item.carb, item.fat, item.gr);
                                handleClose();
                              }
                            } else {
                              addItem(item.name, item.kcal, item.prot, item.carb, item.fat, item.gr);
                            }
                          }}>
                            <Text style={trayMode ? st.addBtnTextOutline : st.addBtnText}>+</Text>
                          </Pressable>
                        </View>
                        {isExpanded && !isCombo && prep && (
                          <View style={{ paddingLeft: 36, paddingBottom: 8 }}>
                            <Text style={{ fontSize: 12, color: '#8A93A2', fontFamily: 'Inter' }}>Preparación: {prep}</Text>
                          </View>
                        )}
                        {isExpanded && isCombo && fav && (
                          <View style={{ paddingLeft: 36, paddingBottom: 8, gap: 6 }}>
                            {fav.items.map((sub, si) => {
                              const subParts = sub.name.split(' · ');
                              const subName = subParts.length >= 2 ? `${subParts[0]} · ${subParts[1]}` : sub.name;
                              const subPrep = subParts.length >= 3 ? subParts[2] : null;
                              return (
                                <View key={si}>
                                  <Text style={{ fontSize: 13, fontWeight: '600', color: '#EEF1F5' }}>{subName}</Text>
                                  <Text style={{ fontSize: 12, color: '#8A93A2', fontFamily: 'JetBrains Mono' }}>{fmtNum(sub.gr)}g · {fmtNum(sub.kcal)} kcal · {fmtNum(sub.prot)}g prot</Text>
                                  {subPrep && <Text style={{ fontSize: 12, color: '#8A93A2', fontFamily: 'Inter' }}>Preparación: {subPrep}</Text>}
                                </View>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              ) : (
                <View style={st.emptyState}>
                  <Text style={st.emptyText}>Tus favoritos aparecerán aquí.</Text>
                  <Text style={st.emptySubtext}>Marca alimentos con ★ para acceso rápido.</Text>
                </View>
              )}

              {/* Toggle bandeja button */}
              <Pressable
                style={trayMode ? st.trayToggleActive : st.trayToggle}
                onPress={() => {
                  const next = !trayMode;
                  setTrayMode(next);
                }}
              >
                <Text style={trayMode ? st.trayToggleTextActive : st.trayToggleText}>
                  {trayMode ? '✓ Registro múltiple activado' : '+ Registra tus comidas frecuentes (desayuno, almuerzo, batidos, etc.)'}
                </Text>
              </Pressable>
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2: RESULTADOS (Tipo-Subtipo pairs) ═══ */}
          {showResults && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* DB results: Tipo - Subtipo */}
              {dbResults.length > 0 && (
                <View>
                  <Text style={st.sectionLabel}>ALIMENTOS</Text>
                  {dbResults.map((item, idx) => (
                    <Pressable key={`db-${idx}`} style={st.row} onPress={() => {
                      const preps = getPreparaciones(item.tipo, item.subtipo);
                      setSelectedTipoSubtipo({ tipo: item.tipo, subtipo: item.subtipo });
                      setPreparaciones(preps);
                      if (preps.length === 1) {
                        // Only one prep → skip step 2, go to register
                        setSelectedPrep(preps[0]);
                        setRegAmount(String(preps[0].porcion_default_g));
                      }
                    }}>
                      <View style={st.rowContent}>
                        <Text style={st.rowName}>{item.tipo} - {item.subtipo}</Text>
                        <Text style={st.rowMeta}>{item.preparaciones} preparacion{item.preparaciones !== 1 ? 'es' : ''}</Text>
                      </View>
                      <Text style={{ fontSize: 16, color: '#565E6E' }}>›</Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {/* AI anchor */}
              {query.trim().length > 1 && (
                <Pressable style={[st.aiButton, dbResults.length === 0 && personalResults.length === 0 && st.aiButtonHighlight]} onPress={handleEstimateAI} disabled={aiLoading}>
                  {aiLoading ? <ActivityIndicator size="small" color={colors.brand} /> : (<><BrandIsotipo size={16} /><Text style={st.aiButtonText}>{dbResults.length === 0 && personalResults.length === 0 ? `Estimar '${query.trim()}' con IA` : '¿No está? Estimar con IA'}</Text></>)}
                </Pressable>
              )}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2b: PREPARACIONES ═══ */}
          {showPrep && selectedTipoSubtipo && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Pressable onPress={() => { setSelectedTipoSubtipo(null); setPreparaciones([]); }} style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', fontFamily: 'Inter' }}>‹ Volver a resultados</Text>
              </Pressable>
              <Text style={st.sectionLabel}>{selectedTipoSubtipo.tipo} - {selectedTipoSubtipo.subtipo}</Text>
              <Text style={{ fontSize: 13, color: '#8A93A2', marginBottom: 14, fontFamily: 'Inter' }}>Elige la preparación</Text>
              {preparaciones.map((prep, idx) => {
                const m = calcMacros(prep, prep.porcion_default_g);
                return (
                  <Pressable key={prep.id} style={[st.row, { borderBottomWidth: idx < preparaciones.length - 1 ? 1 : 0, borderBottomColor: 'rgba(255,255,255,0.06)' }]} onPress={() => { setSelectedPrep(prep); setRegAmount(String(prep.porcion_default_g)); }}>
                    <View style={st.rowContent}>
                      <Text style={st.rowName}>{prep.preparacion}</Text>
                      <Text style={st.rowMeta}>{prep.porcion_default_g}g · {fmtNum(m.kcal)} kcal · {fmtNum(m.prot)}g prot</Text>
                    </View>
                    <Text style={{ fontSize: 16, color: '#565E6E' }}>›</Text>
                  </Pressable>
                );
              })}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2c: REGISTRO (cantidad + macros) ═══ */}
          {showRegister && selectedPrep && selectedTipoSubtipo && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Pressable onPress={() => { setSelectedPrep(null); setRegAmount(''); }} style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', fontFamily: 'Inter' }}>‹ Volver a preparaciones</Text>
              </Pressable>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#EEF1F5', marginBottom: 4, fontFamily: 'Inter' }}>{selectedTipoSubtipo.tipo} - {selectedTipoSubtipo.subtipo}</Text>
              <Text style={{ fontSize: 14, color: '#8A93A2', marginBottom: 20, fontFamily: 'Inter' }}>{selectedPrep.preparacion}</Text>

              {/* Ingredientes */}
              {selectedPrep.ingredientes ? (
                <Text style={{ fontSize: 12, color: '#565E6E', marginBottom: 16, fontFamily: 'Inter' }}>Contiene: {selectedPrep.ingredientes}</Text>
              ) : null}

              {/* Amount input + Portions */}
              <View style={{ flexDirection: 'row', gap: 12, marginBottom: 20 }}>
                <View style={{ flex: 1 }}>
                  <Text style={st.sectionLabel}>GRAMOS</Text>
                  <TextInput
                    style={{ backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, height: 50, color: '#EEF1F5', fontSize: 18, fontWeight: '700', fontFamily: 'JetBrains Mono', textAlign: 'center' }}
                    value={regAmount}
                    onChangeText={setRegAmount}
                    keyboardType="numeric"
                    selectTextOnFocus
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={st.sectionLabel}>PORCIONES</Text>
                  <TextInput
                    style={{ backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, height: 50, color: '#EEF1F5', fontSize: 18, fontWeight: '700', fontFamily: 'JetBrains Mono', textAlign: 'center' }}
                    value={regAmount ? String(Math.round((parseInt(regAmount) || 0) / selectedPrep.porcion_default_g * 10) / 10) : '1'}
                    onChangeText={(v) => {
                      const portions = parseFloat(v.replace(',', '.')) || 0;
                      setRegAmount(String(Math.round(portions * selectedPrep.porcion_default_g)));
                    }}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                  />
                </View>
              </View>

              {/* Macros preview */}
              {(() => {
                const g = parseInt(regAmount) || 0;
                const m = calcMacros(selectedPrep, g);
                return (
                  <View style={{ flexDirection: 'row', gap: 6, marginBottom: 24 }}>
                    <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, padding: 10, alignItems: 'center' }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' }}>{fmtNum(m.kcal)}</Text>
                      <Text style={{ fontSize: 9, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', marginTop: 3 }}>KCAL</Text>
                    </View>
                    <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, padding: 10, alignItems: 'center' }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: colors.ok, fontFamily: 'JetBrains Mono' }}>{m.prot}g</Text>
                      <Text style={{ fontSize: 9, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', marginTop: 3 }}>PROT</Text>
                    </View>
                    <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, padding: 10, alignItems: 'center' }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' }}>{m.carb}g</Text>
                      <Text style={{ fontSize: 9, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', marginTop: 3 }}>CARB</Text>
                    </View>
                    <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 12, padding: 10, alignItems: 'center' }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' }}>{m.fat}g</Text>
                      <Text style={{ fontSize: 9, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', marginTop: 3 }}>GRASA</Text>
                    </View>
                  </View>
                );
              })()}

              {/* CTA Agregar */}
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
                <Pressable style={[st.primaryBtn, { flex: 1 }]} onPress={() => {
                  const g = parseInt(regAmount) || selectedPrep.porcion_default_g;
                  const m = calcMacros(selectedPrep, g);
                  const name = `${selectedTipoSubtipo.tipo} · ${selectedTipoSubtipo.subtipo} · ${selectedPrep.preparacion} · ${g}g`;
                  addItem(name, m.kcal, Math.round(m.prot), Math.round(m.carb), Math.round(m.fat), g);
                  // Reset
                  setSelectedTipoSubtipo(null); setPreparaciones([]); setSelectedPrep(null); setRegAmount('');
                }}>
                  <Text style={st.primaryBtnText}>Agregar</Text>
                </Pressable>
              </View>
              {/* ★ Guardar en lo de siempre */}
              {(() => {
                const g = parseInt(regAmount) || selectedPrep.porcion_default_g;
                const favName = `${selectedTipoSubtipo.tipo} · ${selectedTipoSubtipo.subtipo} · ${selectedPrep.preparacion}`;
                const isFav = isFavorite(favName) || isFavorite(`${favName} · ${g}g`);
                return (
                  <Pressable style={st.favRegisterRow} onPress={() => {
                    const m = calcMacros(selectedPrep, g);
                    toggleFav({ name: favName, kcal: m.kcal, prot: Math.round(m.prot), carb: Math.round(m.carb), fat: Math.round(m.fat), gr: g });
                  }}>
                    <Text style={{ fontSize: 18, color: isFav ? AMBER : '#565E6E' }}>★</Text>
                    <Text style={{ fontSize: 13, color: '#8A93A2', fontFamily: 'Inter' }}>
                      {isFav ? 'En lo de siempre' : 'Guardar en lo de siempre'}
                    </Text>
                  </Pressable>
                );
              })()}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 3: IA ═══ */}
          {showAI && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* Spinner — no subtitle */}
              {aiLoading && !aiEstimate && aiQuestions.length === 0 && (
                <View style={st.aiLoadingBox}>
                  <ActivityIndicator size="large" color={colors.brand} />
                  <Text style={st.aiLoadingText}>Estimando "{query.trim()}"...</Text>
                </View>
              )}
              {/* Error */}
              {aiError && !aiEstimate && (
                <View style={st.aiErrorBox}>
                  <Text style={st.aiErrorText}>No pudimos estimar. Intentá de nuevo.</Text>
                  <Pressable style={st.aiRetryBtn} onPress={handleEstimateAI}><Text style={st.aiRetryText}>Reintentar</Text></Pressable>
                </View>
              )}
              {/* Questions */}
              {aiQuestions.length > 0 && !aiEstimate && (
                <View>
                  {aiQuestions.map(q => (
                    <View key={q.id} style={st.questionGroup}>
                      <Text style={st.questionLabel}>{q.label.toUpperCase()}</Text>
                      <View style={st.chipsWrap}>
                        {q.options.map(opt => (<Pressable key={opt} style={[st.chip, aiAnswers[q.id] === opt && st.chipActive]} onPress={() => setAiAnswers(p => ({ ...p, [q.id]: opt }))}><Text style={[st.chipText, aiAnswers[q.id] === opt && st.chipTextActive]}>{opt}</Text></Pressable>))}
                      </View>
                    </View>
                  ))}
                  <Pressable style={[st.primaryBtn, (!allQAnswered || aiLoading) && { opacity: 0.5 }]} onPress={handleAiSubmit} disabled={!allQAnswered || aiLoading}>
                    {aiLoading ? <ActivityIndicator color="#fff" /> : <Text style={st.primaryBtnText}>Estimar</Text>}
                  </Pressable>
                </View>
              )}
              {/* Estimate result */}
              {aiEstimate && (
                <View>
                  {/* Assumptions banner */}
                  <View style={st.assumptionRow}>
                    <Svg width={14} height={14} viewBox="0 0 14 14"><Polygon points="7,1 13,12 1,12" fill="none" stroke="#5B92E8" strokeWidth={1.4} strokeLinejoin="round" /><Line x1={7} y1={5} x2={7} y2={8} stroke="#5B92E8" strokeWidth={1.4} strokeLinecap="round" /><Circle cx={7} cy={10} r={0.7} fill="#5B92E8" /></Svg>
                    <Text style={st.assumptionText}>{aiAssumptions || 'Porción estándar'}</Text>
                    <Pressable onPress={() => setShowAdjust(!showAdjust)} hitSlop={8}><Text style={st.adjustLink}>{showAdjust ? 'Cerrar' : 'Ajustar ›'}</Text></Pressable>
                  </View>
                  {showAdjust && aiQuestions.length > 0 && (
                    <View style={{ marginBottom: 14 }}>
                      {aiQuestions.map(q => (<View key={`adj-${q.id}`} style={st.questionGroup}><Text style={st.questionLabel}>{q.label.toUpperCase()}</Text><View style={st.chipsWrap}>{q.options.map(opt => (<Pressable key={opt} style={[st.chip, aiAnswers[q.id] === opt && st.chipActive]} onPress={() => setAiAnswers(p => ({ ...p, [q.id]: opt }))}><Text style={[st.chipText, aiAnswers[q.id] === opt && st.chipTextActive]}>{opt}</Text></Pressable>))}</View></View>))}
                      <Pressable style={[st.secondaryBtn, aiLoading && { opacity: 0.5 }]} onPress={handleAiSubmit} disabled={aiLoading}>{aiLoading ? <ActivityIndicator color="#A8B0BD" size="small" /> : <Text style={st.secondaryBtnText}>Recalcular</Text>}</Pressable>
                    </View>
                  )}
                  {/* Macro card */}
                  <View style={st.macroCard}>
                    <Text style={st.macroCardLabel}>PORCIÓN ESTIMADA · {aiEstimate.grams}g</Text>
                    <View style={st.macroRow}>
                      <View style={st.macroBox}><Text style={st.macroNum}>{fmtNum(aiEstimate.kcal)}</Text><Text style={st.macroLabel}>KCAL</Text></View>
                      <View style={st.macroBox}><Text style={[st.macroNum, { color: colors.ok }]}>{fmtNum(aiEstimate.protein)}g</Text><Text style={st.macroLabel}>PROTEÍNA</Text></View>
                    </View>
                  </View>
                  {/* CTA: Agregar full-width */}
                  <Pressable style={st.primaryBtn} onPress={() => addItem(aiEstimate.name || query.trim(), aiEstimate.kcal, aiEstimate.protein, aiEstimate.carbs, aiEstimate.fat, aiEstimate.grams)}>
                    <Text style={st.primaryBtnText}>Agregar</Text>
                  </Pressable>
                  {/* Secondary links: ★ Fijar · Cancelar */}
                  <View style={st.aiSecondaryRow}>
                    <Pressable onPress={() => { toggleFav({ name: aiEstimate.name || query.trim(), kcal: aiEstimate.kcal, prot: aiEstimate.protein, carb: aiEstimate.carbs, fat: aiEstimate.fat, gr: aiEstimate.grams }); showToast('Fijado en lo de siempre'); }} hitSlop={8}>
                      <Text style={st.aiSecondaryLink}>★ Fijar en lo de siempre</Text>
                    </Pressable>
                    <Text style={st.aiSecondaryDot}>·</Text>
                    <Pressable onPress={() => { setAiEstimate(null); setAiQuestions([]); setShowAdjust(false); }} hitSlop={8}>
                      <Text style={st.aiSecondaryLink}>Cancelar</Text>
                    </Pressable>
                  </View>
                </View>
              )}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* Generic toast (centered, fades) */}
          {toast && (
            <View style={st.toastBox}><Text style={st.toastText}>{toast}</Text></View>
          )}
        </View>
      </View>
    </Modal>
  );
}

// ─── Brand Isotipo ───────────────────────────────────────────────────────────
function BrandIsotipo({ size = 16 }: { size?: number }) {
  const r = (size - 3) / 2; const cx = size / 2; const cy = size / 2;
  const top = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const bot = `M ${cx + r} ${cy} A ${r} ${r} 0 0 1 ${cx - r} ${cy}`;
  return (<Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}><G rotation={-45} origin={`${cx}, ${cy}`}><Path d={top} fill="none" stroke="#E2231A" strokeWidth={2.5} strokeLinecap="round" /><Path d={bot} fill="none" stroke="#2E7BE8" strokeWidth={2.5} strokeLinecap="round" /></G></Svg>);
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const st = StyleSheet.create({
  overlay: { flex: 1 },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, top: 80, backgroundColor: '#14181F', borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.10)', paddingHorizontal: 18, paddingTop: 10, flexDirection: 'column' },
  handle: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.18)', alignSelf: 'center', marginBottom: 14 },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { fontSize: 20, fontWeight: '700', color: '#EEF1F5', fontFamily: 'Inter' },
  closeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#1B2029', alignItems: 'center', justifyContent: 'center' },
  closeBtnX: { fontSize: 17, color: '#8A93A2' },

  // Search
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 50, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 14, paddingHorizontal: 14, marginBottom: 16 },
  searchFocused: { borderColor: '#2E7BE8' },
  searchInput: { flex: 1, fontSize: 15, color: '#EEF1F5', fontFamily: 'Inter' },

  body: { flex: 1 },
  sectionLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: '#565E6E', textTransform: 'uppercase', marginBottom: 10 },

  // Row
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  star: { fontSize: 18, lineHeight: 20 },
  rowContent: { flex: 1 },
  rowName: { fontSize: 15, fontWeight: '600', color: '#EEF1F5', fontFamily: 'Inter' },
  rowMeta: { fontSize: 12, color: '#8A93A2', marginTop: 2, fontFamily: 'JetBrains Mono' },

  // Add button — normal
  addBtn: { width: 44, height: 44, borderRadius: 13, backgroundColor: '#E2231A', alignItems: 'center', justifyContent: 'center' },
  addBtnText: { color: '#fff', fontSize: 22, fontWeight: '300', lineHeight: 24 },
  // Add button — outline (tray mode)
  addBtnOutline: { width: 44, height: 44, borderRadius: 13, backgroundColor: 'transparent', borderWidth: 1.5, borderColor: 'rgba(226,35,26,0.6)', alignItems: 'center', justifyContent: 'center' },
  addBtnTextOutline: { color: '#E2231A', fontSize: 22, fontWeight: '300', lineHeight: 24 },

  // Tray toggle button
  trayToggle: { marginTop: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.12)', borderRadius: 14, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center' },
  trayToggleText: { fontSize: 13, color: '#565E6E', fontWeight: '500', textAlign: 'center' },
  trayToggleActive: { marginTop: 16, borderWidth: 1, borderColor: 'rgba(226,35,26,0.35)', backgroundColor: 'rgba(226,35,26,0.08)', borderRadius: 14, paddingVertical: 13, paddingHorizontal: 16, alignItems: 'center' },
  trayToggleTextActive: { fontSize: 13, color: '#E2231A', fontWeight: '600', textAlign: 'center' },

  // Portions
  portionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 10, paddingLeft: 30 },
  portionChip: { backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 11, paddingVertical: 8, paddingHorizontal: 12, alignItems: 'center' },
  portionChipDefault: { borderColor: 'rgba(46,123,232,0.4)' },
  portionGrams: { fontSize: 13, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' },
  portionKcal: { fontSize: 10, color: '#8A93A2', marginTop: 2, fontFamily: 'JetBrains Mono' },
  portionChipOtra: { backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 11, paddingHorizontal: 10, justifyContent: 'center', minWidth: 52 },
  portionOtraInput: { fontSize: 14, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono', textAlign: 'center', minWidth: 32 },

  // Empty
  emptyState: { alignItems: 'center', paddingVertical: 40 },
  emptyText: { fontSize: 14, color: '#8A93A2', marginBottom: 4 },
  emptySubtext: { fontSize: 12, color: '#565E6E' },

  // Quick-add cards
  quickCard: { flex: 1, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 14, padding: 12, alignItems: 'center', justifyContent: 'center' },
  quickCardFlash: { borderColor: 'rgba(47,191,113,0.5)', backgroundColor: 'rgba(47,191,113,0.08)' },
  quickTitle: { fontSize: 13, fontWeight: '700', color: '#EEF1F5', fontFamily: 'Inter', textAlign: 'center' },
  quickKcal: { fontSize: 14, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono', marginTop: 4 },
  quickSub: { fontSize: 10, color: '#8A93A2', fontFamily: 'Inter', marginTop: 3, textAlign: 'center' },

  // AI
  aiButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.12)', borderRadius: 14, paddingVertical: 14, marginTop: 12 },
  aiButtonHighlight: { borderColor: 'rgba(226,35,26,0.4)', backgroundColor: 'rgba(226,35,26,0.05)' },
  aiButtonText: { fontSize: 14, color: '#A8B0BD', fontFamily: 'Inter' },
  aiLoadingBox: { alignItems: 'center', paddingVertical: 50, gap: 14 },
  aiLoadingText: { fontSize: 14, color: '#8A93A2' },
  aiErrorBox: { alignItems: 'center', paddingVertical: 30, gap: 12 },
  aiErrorText: { fontSize: 14, color: '#8A93A2', textAlign: 'center' },
  aiRetryBtn: { borderWidth: 1, borderColor: '#E2231A', borderRadius: 11, paddingHorizontal: 16, paddingVertical: 9 },
  aiRetryText: { fontSize: 13, color: '#E2231A', fontWeight: '600' },
  aiSecondaryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14 },
  aiSecondaryLink: { fontSize: 13, color: '#565E6E' },
  aiSecondaryDot: { fontSize: 13, color: '#565E6E' },

  // Questions / chips
  questionGroup: { marginBottom: 16 },
  questionLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: '#565E6E', textTransform: 'uppercase', marginBottom: 9 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 9, paddingHorizontal: 14, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 11 },
  chipActive: { backgroundColor: '#E2231A', borderColor: '#E2231A' },
  chipText: { fontSize: 14, color: '#A8B0BD', fontFamily: 'Inter' },
  chipTextActive: { color: '#fff', fontWeight: '600' },

  // Assumptions
  assumptionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(46,123,232,0.07)', borderWidth: 1, borderColor: 'rgba(46,123,232,0.22)', borderRadius: 11, padding: 11, marginBottom: 14 },
  assumptionText: { flex: 1, fontSize: 12, color: '#A8B0BD' },
  adjustLink: { fontSize: 12, fontWeight: '600', color: '#2E7BE8' },

  // Macro card
  macroCard: { backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 16, padding: 16, marginBottom: 14 },
  macroCardLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', textTransform: 'uppercase', marginBottom: 12 },
  macroRow: { flexDirection: 'row', gap: 10 },
  macroBox: { flex: 1, alignItems: 'center' },
  macroNum: { fontSize: 26, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' },
  macroLabel: { fontSize: 9, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: '#565E6E', marginTop: 4, textTransform: 'uppercase' },

  // Buttons
  primaryBtn: { height: 54, backgroundColor: '#E2231A', borderRadius: 16, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  primaryBtnText: { fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' },
  secondaryBtn: { height: 44, borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: 14, fontWeight: '600', color: '#A8B0BD' },

  // Tray bar (sticky)
  trayBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(226,35,26,0.5)', borderRadius: 14, padding: 12, marginBottom: 24 },
  trayBadge: { width: 26, height: 26, borderRadius: 8, backgroundColor: '#E2231A', alignItems: 'center', justifyContent: 'center' },
  trayBadgeText: { fontSize: 13, fontWeight: '700', color: '#fff', fontFamily: 'JetBrains Mono' },
  trayBarTitle: { fontSize: 13, fontWeight: '600', color: '#EEF1F5' },
  trayBarSub: { fontSize: 11, color: '#8A93A2', fontFamily: 'JetBrains Mono', marginTop: 1 },
  trayBarArrow: { fontSize: 13, color: '#E2231A', fontWeight: '600' },

  // Tray view
  trayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  trayBackBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#1B2029', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  trayBackText: { fontSize: 13, fontWeight: '600', color: '#8A93A2' },
  trayTitle: { fontSize: 18, fontWeight: '700', color: '#EEF1F5' },
  trayVaciarBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#1B2029', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 7 },
  trayVaciarConfirm: { borderColor: 'rgba(229,162,59,0.4)' },
  trayVaciarText: { fontSize: 13, fontWeight: '500', color: '#565E6E' },
  trayRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' },
  trayDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#E2231A' },
  trayItemName: { fontSize: 14, fontWeight: '600', color: '#EEF1F5' },
  trayItemMeta: { fontSize: 12, color: '#8A93A2', fontFamily: 'JetBrains Mono', marginTop: 2 },
  trayRemoveBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#1B2029', alignItems: 'center', justifyContent: 'center' },
  trayTotalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)', marginTop: 8 },
  trayTotalLabel: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: '#565E6E' },
  trayTotalVal: { fontSize: 14, fontWeight: '700', color: '#EEF1F5', fontFamily: 'JetBrains Mono' },
  trayCTA: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)' },

  // Accordion
  accordionHeader: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.08)', marginTop: 8 },
  accordionTitle: { fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: '#565E6E', textTransform: 'uppercase' },
  accordionSub: { fontSize: 12, color: '#8A93A2', marginTop: 2 },
  accordionBody: { paddingBottom: 12 },
  accordionInput: { backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', borderRadius: 10, height: 42, color: '#EEF1F5', fontSize: 14, paddingHorizontal: 12, marginTop: 10 },

  // Toast (generic — centered)
  toastBox: { position: 'absolute', top: '45%', left: 40, right: 40, backgroundColor: '#1B2029', borderWidth: 1, borderColor: 'rgba(226,35,26,0.4)', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 11, alignItems: 'center' },
  toastText: { fontSize: 13, color: '#EEF1F5' },

  // Fav register row
  favRegisterRow: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', paddingVertical: 12 },
});
