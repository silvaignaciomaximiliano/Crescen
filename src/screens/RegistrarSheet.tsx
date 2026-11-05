import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, ScrollView, Pressable, StyleSheet,
  Modal, ActivityIndicator, Platform, Keyboard, Animated, PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Line, G, Path, Polygon } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { colors } from '../theme';
import { Touchable } from '../ui/Touchable';
import { fmtNum } from '../utils/format';
import { unitSuffix } from '../utils/unitSuffix';
import { useFoodFavorites, FavItem } from '../hooks/useFoodFavorites';
import { useSharedFoods } from '../hooks/useSharedFoods';
import { useAiCache } from '../hooks/useAiCache';
import { useUserFoods, CreateUserFoodInput } from '../hooks/useUserFoods';
import { searchFoods, getPreparaciones, calcMacros, FoodSearchResult, FoodPreparacion } from '../data/foods';
import { authFetch } from '../lib/authFetch';
import { trackEvent } from '../lib/analytics';
import { LabelEntrySheet, LabelEntryData } from './LabelEntrySheet';
import NetInfo from '@react-native-community/netinfo';
import { BarcodeScannerView, isScannerAvailable } from './BarcodeScannerView';
import { ManualGtinEntry } from './ManualGtinEntry';
import { ProductFoundCard } from './ProductFoundCard';
import { fetchProductByBarcode, hasCompleteMacros, getProductDisplayName, getProductBrand, extractMacros } from '../lib/openFoodFacts';
import { normalizeProductName, normalizeManualName } from '../utils/normalizeProductName';
import { sanitizeMacros } from '../utils/sanitizeMacros';
import { getQualityMessage } from '../utils/qualitySignals';
import { Sentry, captureError, addBreadcrumb } from '../lib/sentry';
import { isNetworkError } from '../lib/isNetworkError';

// Mensaje único cuando el registro NO se guarda (insert devolvió false). NO afirma causa:
// el fallo puede ser red o de base, y desde el cliente no siempre se distingue. El caso de
// SIN-CONEXIÓN real ya tiene su propio mensaje ("Sin conexión...") en el gate de NetInfo previo.
const SAVE_FAILED_MSG = 'No se pudo guardar el registro. Intenta de nuevo.';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Props {
  visible: boolean;
  onClose: () => void;
  onAddFood: (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number, sub?: FavItem[], accumulate?: boolean, unit?: 'g' | 'ml', portionSizeG?: number | null) => Promise<false | void> | void;
  onAddToHistory: (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number) => void;
  userFoodsExt: { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number }[];
}

type AiQuestion = { label: string; id: string; options: string[]; default?: string };
type AiEstimate = {
  name: string;       // legacy — kept for cache compat
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
  grams: number;
  unit?: 'g' | 'ml'; // declared by AI — 'g' if absent (safe default)
  // Structured fields from ai-estimate (build 59+)
  tipo?: string;
  subtipo?: string;
  preparacion?: string;
  marca?: string | null;
  kcal100?: number;
  prot100?: number;
  carb100?: number;
  fat100?: number;
};
type TrayItem = { name: string; kcal: number; prot: number; carb: number; fat: number; gr: number };

// ─── Constants ───────────────────────────────────────────────────────────────
const AMBER = '#E5A23B';
const UNDO_TIMEOUT = 3200;
const TRAY_LABELS = ['Desayuno', 'Almuerzo', 'Colación', 'Cena', 'Otro'] as const;

/** Closed vocabulary of valid preparation values from the catalog */
const VALID_PREPARACIONES = [
  'Estándar', 'Plancha', 'Horno', 'Vapor', 'Frito', 'Crudo', 'Cocido',
  'Parrilla', 'Olla', 'Sartén', 'Asada', 'Natural', 'Fresco', 'Fresca',
  'Duro', 'Revuelto', 'Pochado', 'Salteado', 'Rebanada',
];

/** Normalize a free-text preparation value to the catalog vocabulary.
 *  Returns the canonical value or null if no match found. */
function normalizePreparacionOption(raw: string): string | null {
  const lower = raw.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  // Direct match
  for (const v of VALID_PREPARACIONES) {
    if (v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') === lower) return v;
  }
  // Common synonyms
  const synonyms: Record<string, string> = {
    'a la plancha': 'Plancha', 'a la parrilla': 'Parrilla', 'al horno': 'Horno',
    'al vapor': 'Vapor', 'hervido': 'Cocido', 'hervida': 'Cocido',
    'a la sarten': 'Sartén', 'en sarten': 'Sartén',
    'a la olla': 'Olla', 'guisado': 'Olla', 'guisada': 'Olla',
    'asado': 'Parrilla', 'asada': 'Asada', 'grillado': 'Parrilla',
    'cruda': 'Crudo', 'crudas': 'Crudo', 'crudos': 'Crudo',
    'frita': 'Frito', 'fritas': 'Frito', 'fritos': 'Frito',
    'cocida': 'Cocido', 'cocidas': 'Cocido', 'cocidos': 'Cocido',
    'salteada': 'Salteado', 'salteadas': 'Salteado', 'salteados': 'Salteado',
    'pochado': 'Pochado', 'pochada': 'Pochado',
    'natural': 'Natural', 'fresco': 'Fresco', 'fresca': 'Fresca',
    'tostada': 'Horno', 'horneado': 'Horno', 'horneada': 'Horno',
  };
  if (synonyms[lower]) return synonyms[lower];
  return null;
}

/** Sanitize AI questions: enforce catalog vocabulary for preparation options */
function sanitizeAiQuestions(questions: AiQuestion[]): AiQuestion[] {
  return questions.map(q => {
    // If this is a preparation question, replace options with valid vocabulary
    const isPrep = q.id === 'preparacion' || q.id === 'prep' || q.id === 'coccion'
      || q.label.toLowerCase().includes('preparaci') || q.label.toLowerCase().includes('cocci');
    if (isPrep) {
      const validOptions: string[] = [];
      for (const opt of q.options) {
        const normalized = normalizePreparacionOption(opt);
        if (normalized && !validOptions.includes(normalized)) {
          validOptions.push(normalized);
        }
      }
      // If no options map to the vocabulary, discard the question entirely.
      // Use "Estándar" as default — better than offering inapplicable options.
      if (validOptions.length === 0) {
        return null; // will be filtered out below
      }
      return { ...q, id: 'preparacion', options: validOptions };
    }
    // If this is a portion question, normalize id
    const isPorcion = q.id === 'porcion' || q.id === 'cantidad' || q.id === 'tamano'
      || q.label.toLowerCase().includes('porci') || q.label.toLowerCase().includes('cantid') || q.label.toLowerCase().includes('tamaño');
    if (isPorcion) {
      return { ...q, id: 'porcion' };
    }
    return q;
  }).filter((q): q is AiQuestion => q !== null);
}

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
  const { search: searchShared } = useSharedFoods();
  const { get: getCached, set: setCached } = useAiCache();
  const { search: searchUserFoods, upsertFood, upsertFoodByGtin, findByGtin, deleteFood } = useUserFoods();
  const insets = useSafeAreaInsets();

  // ─── Label entry state ───────────────────────────────────────────────────────
  const [labelSheetVisible, setLabelSheetVisible] = useState(false);
  const [labelPrefill, setLabelPrefill] = useState<LabelEntryData>({ tipo: 'Preparación', subtipo: '', preparacion: 'Estándar', marca: null });
  // ─── Manual entry (direct, no barcode) ──────────────────────────────────────
  const [manualEntryOpen, setManualEntryOpen] = useState(false);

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
  const [aiUserAdjusted, setAiUserAdjusted] = useState(false);
  // Save AI-estimated food to "mis alimentos"? Default ON. Reset in resetAI.
  const [saveAiToMyFoods, setSaveAiToMyFoods] = useState(true);

  // Toast
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Declarado acá arriba (no más abajo) porque handleBarcodeRegister y handleQuickAdd
  // lo referencian en sus deps y se definen antes que la sección de búsqueda.
  const showToast = useCallback((msg: string, duration?: number) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    // Errors (no duration) persist until dismissed; confirmations auto-dismiss
    if (duration) {
      toastTimer.current = setTimeout(() => setToast(null), duration);
    }
  }, []);

  // Delete user food confirmation
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  // Explicit origin flag: set when paso 2c is opened from a user food
  const [userFoodOriginId, setUserFoodOriginId] = useState<string | null>(null);

  // ─── Barcode flow state ────────────────────────────────────────────────────
  type BarcodeStep = 'idle' | 'scanning' | 'manual_gtin' | 'product_found' | 'loading';
  const [barcodeStep, setBarcodeStep] = useState<BarcodeStep>('idle');
  const [barcodeProduct, setBarcodeProduct] = useState<{
    name: string; brand: string | null; kcal100: number; prot100: number;
    carb100: number; fat100: number; nutritionBase: '100g' | '100ml';
    porcionG: number; qualityMessage: string; gtin: string; source: 'off' | 'cache';
  } | null>(null);
  // GTIN to pass to LabelEntrySheet when product not found
  const [barcodeLabelGtin, setBarcodeLabelGtin] = useState<string | undefined>(undefined);
  const [barcodeLabelBrand, setBarcodeLabelBrand] = useState<string | undefined>(undefined);
  const [barcodeLabelNutrBase, setBarcodeLabelNutrBase] = useState<'100g' | '100ml' | undefined>(undefined);
  const [barcodeOfflineMsg, setBarcodeOfflineMsg] = useState<string | undefined>(undefined);

  /** Handle a GTIN resolved from scanner or manual entry */
  const handleGtinResolved = useCallback(async (gtin: string) => {
    setBarcodeStep('loading');

    try {
      // 1. Check local cache first (user_foods with GTIN)
      const cached = findByGtin(gtin);
      if (cached) {
        const qMsg = getQualityMessage(undefined, undefined, cached.kcal100, cached.prot100, cached.carb100, cached.fat100);
        setBarcodeProduct({
          name: cached.subtipo, brand: cached.marca, kcal100: cached.kcal100,
          prot100: cached.prot100, carb100: cached.carb100, fat100: cached.fat100,
          nutritionBase: cached.nutrition_base, porcionG: cached.porcion_default_g,
          qualityMessage: qMsg, gtin, source: 'cache',
        });
        setBarcodeStep('product_found');
        trackEvent('barcode_cache_hit', 'registrar', { gtin });
        return;
      }

      // 2. Check connectivity (instrumented — NetInfo.fetch can reject on iOS)
      let netState: { isConnected: boolean | null; isInternetReachable: boolean | null };
      try {
        netState = await NetInfo.fetch();
      } catch (netErr) {
        addBreadcrumb({ category: 'barcode', message: `NetInfo.fetch() threw: ${netErr instanceof Error ? netErr.message : netErr}`, level: 'warning' });
        // Assume online and let fetchProductByBarcode handle the real network check
        netState = { isConnected: true, isInternetReachable: true };
      }

      if (!(netState.isConnected && netState.isInternetReachable !== false)) {
        setBarcodeLabelGtin(gtin);
        setBarcodeOfflineMsg('Sin conexión — ingresa los datos de la etiqueta manualmente');
        setLabelSheetVisible(true);
        setBarcodeStep('idle');
        trackEvent('barcode_offline', 'registrar', { gtin });
        return;
      }

      // 3. Query Open Food Facts (has internal 10s timeout + try/catch → returns null on failure)
      const product = await fetchProductByBarcode(gtin);

      if (!product) {
        setBarcodeLabelGtin(gtin);
        setBarcodeOfflineMsg('No encontramos este producto. Ingresa los datos de la etiqueta.');
        setLabelSheetVisible(true);
        setBarcodeStep('idle');
        trackEvent('barcode_not_found', 'registrar', { gtin });
        return;
      }

      const macros = extractMacros(product);
      if (!macros) {
        const displayName = getProductDisplayName(product);
        const brand = getProductBrand(product);
        setBarcodeLabelGtin(gtin);
        setBarcodeLabelBrand(brand || undefined);
        setBarcodeLabelNutrBase(product.nutrition_data_per?.includes('ml') ? '100ml' : '100g');
        setLabelPrefill({ tipo: 'Preparación', subtipo: displayName, preparacion: 'Estándar', marca: brand });
        setBarcodeOfflineMsg('Encontramos el producto pero sin información nutricional completa.');
        setLabelSheetVisible(true);
        setBarcodeStep('idle');
        trackEvent('barcode_incomplete', 'registrar', { gtin, name: displayName });
        return;
      }

      // Case A: product found with complete macros
      let displayName: string;
      let qMsg: string;
      try {
        displayName = normalizeProductName(getProductDisplayName(product), getProductBrand(product));
        qMsg = getQualityMessage(
          product.completeness, product.data_quality_errors_tags,
          macros.kcal100, macros.prot100, macros.carb100, macros.fat100
        );
      } catch (normErr) {
        addBreadcrumb({ category: 'barcode', message: `normalizeProductName/getQualityMessage threw: ${normErr instanceof Error ? normErr.message : normErr}`, level: 'warning' });
        // Align fallback with normalizeProductName: raw name → brand → generic.
        displayName = getProductDisplayName(product) || getProductBrand(product) || 'Producto sin nombre';
        qMsg = 'Revisa los valores antes de registrar';
      }

      const brand = getProductBrand(product);
      setBarcodeProduct({
        name: displayName, brand, kcal100: macros.kcal100, prot100: macros.prot100,
        carb100: macros.carb100, fat100: macros.fat100, nutritionBase: macros.nutritionBase,
        porcionG: macros.servingG || 100, qualityMessage: qMsg, gtin, source: 'off',
      });
      setBarcodeStep('product_found');
      trackEvent('barcode_found', 'registrar', { gtin, name: displayName });

    } catch (e) {
      // Global safety net — barcodeStep must NEVER stay stuck in 'loading'
      captureError(e instanceof Error ? e : new Error(String(e)), {
        level: 'error',
        tags: { source: 'barcode', flow: 'gtin_resolve' },
        extra: { gtin, step: 'handleGtinResolved' },
      });
      setBarcodeLabelGtin(gtin);
      setBarcodeOfflineMsg('Ocurrió un error al buscar. Ingresa los datos manualmente.');
      setLabelSheetVisible(true);
      setBarcodeStep('idle');
    }
  }, [findByGtin]);

  // ─── Hoisted declarations (needed by handleBarcodeRegister and addItem) ────

  const resetAI = useCallback(() => {
    setAiLoading(false); setAiQuestions([]); setAiAnswers({});
    setAiEstimate(null); setAiAssumptions(''); setShowAdjust(false); setAiError(false);
    setAiUserAdjusted(false); setSaveAiToMyFoods(true);
  }, []);

  const handleClose = useCallback(() => {
    setQuery(''); setExpandedIdx(null); setCustomGrams(''); resetAI();
    setShowTrayView(false);
    setTrayMode(false);
    setTray([]);
    setVaciarConfirm(false);
    if (vaciarTimer.current) { clearTimeout(vaciarTimer.current); vaciarTimer.current = null; }
    setTraySaveOpen(false); setTraySaveLabel(getLabelByHour()); setTraySaveCustom('');
    setSelectedTipoSubtipo(null); setPreparaciones([]); setSelectedPrep(null); setRegAmount(''); setUserFoodOriginId(null);
    setPendingFavAction(null); // Discard uncommitted favorite action
    // Reset barcode flow state
    setBarcodeStep('idle');
    setBarcodeProduct(null);
    setBarcodeLabelGtin(undefined);
    setBarcodeLabelBrand(undefined);
    setBarcodeLabelNutrBase(undefined);
    setBarcodeOfflineMsg(undefined);
    // Reset sub-sheets (critical for always-mounted: prevents stale visible state)
    setLabelSheetVisible(false);
    setManualEntryOpen(false);
    setDeleteTarget(null);
    setDeleteLoading(false);
    setToast(null);
    if (toastTimer.current) { clearTimeout(toastTimer.current); toastTimer.current = null; }
    setQuickFlash(null);
    onClose();
  }, [onClose, resetAI]);

  // Toggle favorite — DEFERRED: only persists on registration confirm
  // pendingFavAction: null (no change), 'add' (mark as fav), 'remove' (unmark)
  const [pendingFavAction, setPendingFavAction] = useState<{ action: 'add' | 'remove'; item: FavItem; existingId?: string } | null>(null);
  // Ref mirrors state to avoid stale closure in commitPendingFav
  const pendingFavActionRef = useRef<typeof pendingFavAction>(null);
  useEffect(() => { pendingFavActionRef.current = pendingFavAction; }, [pendingFavAction]);

  /** Commit pending favorite action (called on registration confirm).
   * Uses ref to avoid stale closure — pendingFavAction may have changed
   * after the calling useCallback was memoized. */
  const commitPendingFav = useCallback(async () => {
    const action = pendingFavActionRef.current;
    if (!action) return;
    if (action.action === 'add') {
      await addFavorite(action.item.name, [action.item]);
    } else if (action.action === 'remove' && action.existingId) {
      await removeFavorite(action.existingId);
    }
    setPendingFavAction(null);
  }, [addFavorite, removeFavorite]);

  const toggleFav = useCallback((item: FavItem) => {
    // Haptic feedback on star tap
    if (Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    const ex = favorites.find(f => f.items.length === 1 && f.items[0].name.toLowerCase() === item.name.toLowerCase());
    if (pendingFavAction) {
      // Already pending — cancel it (toggle back)
      setPendingFavAction(null);
    } else if (ex) {
      // Currently a favorite — stage removal
      setPendingFavAction({ action: 'remove', item, existingId: ex.id });
    } else {
      // Not a favorite — stage addition
      setPendingFavAction({ action: 'add', item });
    }
  }, [favorites, pendingFavAction]);

  /** Check if item appears as favorite (considering pending action) */
  const isEffectiveFav = useCallback((name: string): boolean => {
    const existsInDB = favorites.some(f => f.items.some(i => i.name.toLowerCase() === name.toLowerCase()) || f.name.toLowerCase() === name.toLowerCase());
    if (!pendingFavAction) return existsInDB;
    const pendingName = pendingFavAction.item.name.toLowerCase();
    if (name.toLowerCase() === pendingName) {
      return pendingFavAction.action === 'add';
    }
    return existsInDB;
  }, [favorites, pendingFavAction]);

  /** Register product from ProductFoundCard */
  const handleBarcodeRegister = useCallback(async (gramos: number, adjustedMacros?: { kcal100: number; prot100: number; carb100: number; fat100: number }, userAdjusted?: boolean, editedName?: string, saveToMyFoods: boolean = true) => {
    if (!barcodeProduct) return;
    const { name: origName, brand, kcal100: origKcal, prot100: origProt, carb100: origCarb, fat100: origFat, nutritionBase, gtin, source, porcionG } = barcodeProduct;
    // Use the name the user edited in the card, if any; otherwise the derived one.
    const name = editedName?.trim() || origName;
    
    // Use adjusted macros if user edited them, otherwise original
    const kcal100 = adjustedMacros?.kcal100 ?? origKcal;
    const prot100 = adjustedMacros?.prot100 ?? origProt;
    const carb100 = adjustedMacros?.carb100 ?? origCarb;
    const fat100 = adjustedMacros?.fat100 ?? origFat;
    
    const factor = gramos / 100;
    const kcal = Math.round(kcal100 * factor);
    const prot = Math.round(prot100 * factor * 10) / 10;
    const carb = Math.round(carb100 * factor * 10) / 10;
    const fat = Math.round(fat100 * factor * 10) / 10;

    // 1. Register in food_logs (today's record). Await the result: if the insert failed
    //    (network or DB), DON'T close — show feedback and let the user retry. Antes se
    //    cerraba sin chequear → el usuario creía que guardó y no guardó.
    const displayName = `${name} · Estándar · ${gramos}${nutritionBase === '100ml' ? ' ml' : 'g'}`;
    const barcodeUnit: 'g' | 'ml' = nutritionBase === '100ml' ? 'ml' : 'g';
    const barcodeResult = await onAddFood(displayName, kcal, prot, carb, fat, gramos, undefined, undefined, barcodeUnit);
    if (barcodeResult === false) { showToast(SAVE_FAILED_MSG); return; }

    // 2. Close FIRST — prevents Modal dismiss race condition on iOS (scroll block bug)
    const origen = userAdjusted ? 'user_adjusted' as const : (source === 'off' ? 'off' as const : 'off' as const);
    setBarcodeProduct(null);
    setBarcodeStep('idle');
    handleClose();
    trackEvent('barcode_registered', 'registrar', { gtin, name, gramos, source });

    // 3. Persist to user_foods (only if the user kept "Guardar en mis alimentos")
    // + favorites AFTER close (non-blocking for UX). The food_log is already saved
    // above. If not saved, the next scan of this GTIN re-queries Open Food Facts —
    // fine, OFF is the source. setState calls post-unmount are no-ops in React.
    Promise.all([
      saveToMyFoods
        ? upsertFoodByGtin({
            gtin, tipo: null, subtipo: name, preparacion: 'Estándar',
            marca: brand, porcion_default_g: gramos, kcal100, prot100, carb100, fat100,
            origen, nutrition_base: nutritionBase,
          })
        : Promise.resolve(null),
      commitPendingFav(),
    ]).catch((err) => {
      captureError(err instanceof Error ? err : new Error(String(err)), {
        level: 'warning',
        tags: { source: 'barcode', action: 'post_close_persist' },
        extra: { gtin, name },
      });
    });
  }, [barcodeProduct, onAddFood, upsertFoodByGtin, handleClose, commitPendingFav, showToast]);

  // Keyboard height (Android fix — Modal doesn't respect windowSoftInputMode).
  // NOTE: this is the ORIGINAL of the pattern now extracted to useKeyboardHeight()
  // (src/hooks/useKeyboardHeight.ts). Kept inline here on purpose — this is the one
  // screen that reliably works on Android, so it's not migrated to avoid risking it.
  // New screens should use the hook.
  const [kbHeight, setKbHeight] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  // Refs to focus the amount/portions inputs when their wrapper is tapped (RN Web dead-zone fix)
  const gramsInputRef = useRef<TextInput>(null);
  const portionsInputRef = useRef<TextInput>(null);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => setKbHeight(e.endCoordinates.height));
    const hideSub = Keyboard.addListener(hideEvent, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, []);

  // ─── Breadcrumb on open (trace last modal before a freeze) ──────────────────
  useEffect(() => {
    if (visible) addBreadcrumb({ category: 'ui.modal', message: 'open modal: RegistrarSheet', level: 'info' });
  }, [visible]);

  // ─── Escape key to close (web only) ────────────────────────────────────────
  useEffect(() => {
    if (Platform.OS !== 'web' || !visible) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [visible, handleClose]);

  // ─── Swipe-to-dismiss on handle ─────────────────────────────────────────────
  // Pattern shared with LabelEntrySheet. If a third sheet needs this, extract to
  // a shared hook (useSwipeToDismiss) instead of copying a third time.
  const sheetTranslateY = useRef(new Animated.Value(0)).current;
  const DISMISS_THRESHOLD = 80;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, g) => g.dy > 5, // Only capture downward movement
      onPanResponderMove: (_, g) => {
        if (g.dy > 0) sheetTranslateY.setValue(g.dy); // Only allow downward
      },
      onPanResponderRelease: (_, g) => {
        if (g.dy > DISMISS_THRESHOLD) {
          // Dismiss: animate out then close
          Animated.timing(sheetTranslateY, {
            toValue: 600,
            duration: 200,
            useNativeDriver: true,
          }).start(() => {
            sheetTranslateY.setValue(0);
            handleClose();
          });
        } else {
          // Snap back
          Animated.spring(sheetTranslateY, {
            toValue: 0,
            useNativeDriver: true,
            tension: 80,
            friction: 10,
          }).start();
        }
      },
    })
  ).current;

  // Undo (removed — closing sheet is sufficient feedback)

  // ─── Helpers ────────────────────────────────────────────────────────────────
  // Quick-add flash state
  const [quickFlash, setQuickFlash] = useState<'sugar' | 'oil' | null>(null);

  const handleQuickAdd = useCallback(async (type: 'sugar' | 'oil') => {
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
      const result = await onAddFood(name, kcal, 0, carb, fat, 5, undefined, true);
      if (result === false) { showToast(SAVE_FAILED_MSG); return; }
    }
    setQuickFlash(type);
    setTimeout(() => setQuickFlash(null), 600);
  }, [onAddFood, trayMode, showToast]);

  // ─── Search (V2: Tipo-Subtipo pairs + user history + user foods) ──────────────
  const dbResults: FoodSearchResult[] = query.trim().length >= 2 ? searchFoods(query) : [];
  const personalResults = query.trim() ? userFoodsExt.filter(f => f.name.toLowerCase().includes(query.toLowerCase().trim())).slice(0, 5) : [];
  const userFoodResults = query.trim().length >= 2 ? searchUserFoods(query) : [];

  const isFavorite = useCallback((name: string) => favorites.some(f => f.items.some(i => i.name.toLowerCase() === name.toLowerCase()) || f.name.toLowerCase() === name.toLowerCase()), [favorites]);

  // "Lo de siempre" — ALL favorites (use favorite name, aggregate macros)
  const loSiempre = reorderByTime(
    favorites.map(f => {
      const kcal = f.items.reduce((s, i) => s + i.kcal, 0);
      const prot = f.items.reduce((s, i) => s + i.prot, 0);
      const carb = f.items.reduce((s, i) => s + i.carb, 0);
      const fat = f.items.reduce((s, i) => s + i.fat, 0);
      const gr = f.items.reduce((s, i) => s + i.gr, 0);
      // Unit: if all items share the same unit, use it; mixed → undefined → 'g'
      const units = f.items.map(i => i.unit || 'g');
      const unit: 'g' | 'ml' | undefined = units.every(u => u === units[0]) ? units[0] as 'g' | 'ml' : undefined;
      return { name: f.name, kcal, prot, carb, fat, gr, unit };
    })
  );

  // ─── Add food (direct or tray) ──────────────────────────────────────────────
  const addItem = useCallback(async (name: string, kcal: number, prot: number, carb: number, fat: number, gr: number, itemUnit?: 'g' | 'ml', portionSizeG?: number | null) => {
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
      // Check connectivity before attempting to save
      const netState = await NetInfo.fetch();
      if (!(netState.isConnected && netState.isInternetReachable !== false)) {
        showToast('Sin conexión. No se pudo guardar el registro.');
        return; // Don't close modal — user keeps their data
      }
      const result = await onAddFood(name, safeKcal, safeProt, safeCarb, safeFat, safeGr, undefined, undefined, itemUnit, portionSizeG ?? null);
      if (result === false) {
        // Insert failed — NO afirmar causa (puede ser red o base). El detalle real ya se
        // reportó a Sentry en addFood. El caso de sin-conexión real lo cubre el gate NetInfo previo.
        showToast(SAVE_FAILED_MSG);
        return; // Don't close modal — user keeps their data
      }
      onAddToHistory(name, safeKcal, safeProt, safeCarb, safeFat, safeGr);
      commitPendingFav();
      trackEvent('food_registered', 'registrar', { name, kcal: safeKcal, source: 'direct' });
      handleClose();
    }
  }, [trayMode, onAddFood, onAddToHistory, handleClose, commitPendingFav]);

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
    const trayResult = await onAddFood(comboName, totalKcal, totalProt, totalCarb, totalFat, totalGr, [...tray]);
    if (trayResult === false) { showToast(SAVE_FAILED_MSG); return; } // No cerrar ni vaciar: el usuario conserva su combo para reintentar.
    commitPendingFav(); // Persist any pending favorite action
    trackEvent('tray_registered', 'registrar', { name: comboName, items: tray.length, kcal: totalKcal, saved_favorite: shouldSave });
    // Reset
    setTray([]); setTrayMode(false); setShowTrayView(false);
    setTraySaveOpen(false); setTraySaveLabel(getLabelByHour()); setTraySaveCustom('');
    onClose();
    setQuery(''); setExpandedIdx(null); setCustomGrams(''); resetAI();
  }, [tray, onAddFood, addFavorite, onClose, resetAI, showToast]);

  // ─── AI handlers ────────────────────────────────────────────────────────────
  const handleEstimateAI = useCallback(async () => {
    const nombre = query.trim(); if (!nombre) return;
    const cached = getCached(nombre.toLowerCase());
    if (cached) { setAiEstimate({ name: nombre, kcal: cached.kcal, protein: cached.prot, carbs: cached.carb, fat: cached.fat, grams: cached.grams }); setAiAssumptions('Porción estándar'); return; }
    setAiLoading(true); setAiError(false); setAiEstimate(null); setAiQuestions([]); setAiAnswers({});
    try {
      const res = await authFetch('/functions/v1/ai-estimate', { body: { food: nombre }, allowAnonymous: true });
      if (!res) { setAiError(true); setAiLoading(false); return; }
      if (!res.ok) { setAiError(true); setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.needsClarification) {
        const qs = sanitizeAiQuestions((parsed.questions ?? []).slice(0, 4) as AiQuestion[]);
        setAiQuestions(qs);
        const defs: Record<string, string> = {};
        for (const q of qs) { defs[q.id] = q.default || q.options?.[0] || ''; }
        setAiAnswers(defs);
      } else if (parsed.estimate) {
        const e = parsed.estimate;
        setCached(nombre.toLowerCase(), { kcal: e.kcal, prot: e.protein, carb: e.carbs, fat: e.fat, grams: e.grams });
        setAiEstimate(e); setAiAssumptions('Porción estándar');
        trackEvent('ai_estimate_direct', 'registrar', { food: nombre });
      }
    } catch (e) {
      // Report only real errors; a no-signal failure is the user's environment, not a bug.
      if (!isNetworkError(e)) captureError(e instanceof Error ? e : new Error(String(e)), { level: 'warning', tags: { source: 'ai_estimate', phase: 'direct' } });
      setAiError(true);
    }
    setAiLoading(false);
  }, [query, getCached, setCached]);

  const handleAiSubmit = useCallback(async () => {
    const nombre = query.trim();
    const detalles = Object.entries(aiAnswers).map(([k, v]) => `${k}: ${v}`).join(', ');
    setAiLoading(true); setAiError(false);
    try {
      const res = await authFetch('/functions/v1/ai-estimate', { body: { food: nombre, details: detalles }, allowAnonymous: true });
      if (!res) { setAiError(true); setAiLoading(false); return; }
      if (!res.ok) { setAiError(true); setAiLoading(false); return; }
      const parsed = await res.json();
      if (parsed.estimate) {
        const e = parsed.estimate;

        // DIRECT MAPPING: override structured fields with user's explicit answers.
        // These are certain data from the user, not inferences from the model.
        if (aiAnswers.preparacion && VALID_PREPARACIONES.includes(aiAnswers.preparacion)) {
          e.preparacion = aiAnswers.preparacion;
        } else if (!e.preparacion) {
          // Question was discarded (no valid options) — default to Estándar
          e.preparacion = 'Estándar';
        }
        if (aiAnswers.porcion) {
          const parsedG = parseInt(aiAnswers.porcion.replace(/[^\d]/g, ''));
          if (parsedG > 0) {
            e.gramos = parsedG;
            e.grams = parsedG;
          }
        }

        setCached(`${nombre.toLowerCase()}|${detalles.toLowerCase()}`, { kcal: e.kcal, prot: e.protein, carb: e.carbs, fat: e.fat, grams: e.grams });
        setAiEstimate(e); setAiAssumptions(Object.values(aiAnswers).join(' · '));
      }
    } catch (err) {
      if (!isNetworkError(err)) captureError(err instanceof Error ? err : new Error(String(err)), { level: 'warning', tags: { source: 'ai_estimate', phase: 'with_answers' } });
      setAiError(true);
    }
    setAiLoading(false);
  }, [query, aiAnswers, setCached]);

  const allQAnswered = aiQuestions.length > 0 && aiQuestions.every(q => aiAnswers[q.id]);
  const showAI = aiQuestions.length > 0 || aiEstimate !== null || aiError;
  const showPrep = selectedTipoSubtipo !== null && !selectedPrep && !showAI;
  const showRegister = selectedPrep !== null && !showAI;
  const showResults = query.trim().length > 0 && !showAI && !showPrep && !showRegister;
  const showHub = !query.trim() && !showAI && !showPrep && !showRegister;

  // ─── Tray totals ────────────────────────────────────────────────────────────
  const trayKcal = tray.reduce((s, i) => s + i.kcal, 0);
  const trayProt = tray.reduce((s, i) => s + i.prot, 0);

  // ═══════════════════════════════════════════════════════════════════════════════
  // RENDER: Vista Bandeja
  // ═══════════════════════════════════════════════════════════════════════════════
  if (showTrayView) {
    return (
      <Modal visible={visible && !labelSheetVisible && !manualEntryOpen} animationType="slide" transparent>
        <View style={st.overlay}>
          <Pressable style={st.scrim} onPress={handleClose} />
          <Animated.View style={[st.sheet, { transform: [{ translateY: sheetTranslateY }], paddingBottom: Platform.OS === 'android' ? insets.bottom : 0 }]}>
            <View style={st.handleZone} {...panResponder.panHandlers}>
              <View style={st.handle} />
            </View>
            {/* Header: ← Buscar | Bandeja | Vaciar */}
            <View style={st.trayHeader}>
              <Touchable style={st.trayBackBtn} onPress={() => setShowTrayView(false)}>
                <Svg width={10} height={10} viewBox="0 0 10 10"><Path d="M7 1L3 5L7 9" fill="none" stroke="#8A93A2" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                <Text style={st.trayBackText}>Buscar</Text>
              </Touchable>
              <Text style={st.trayTitle}>Bandeja</Text>
              <Touchable
                style={[st.trayVaciarBtn, vaciarConfirm && st.trayVaciarConfirm]}
                onPress={() => {
                  if (vaciarConfirm) {
                    setTray([]); setTrayMode(false); setShowTrayView(false); setVaciarConfirm(false);
                    showToast('Bandeja vaciada', 1500);
                  } else {
                    setVaciarConfirm(true);
                    if (vaciarTimer.current) clearTimeout(vaciarTimer.current);
                    vaciarTimer.current = setTimeout(() => setVaciarConfirm(false), 3000);
                  }
                }}
              >
                <Svg width={14} height={14} viewBox="0 0 14 14"><Path d="M2 4h10M5 4V3a1 1 0 011-1h2a1 1 0 011 1v1M4 4v8a1 1 0 001 1h4a1 1 0 001-1V4" fill="none" stroke={vaciarConfirm ? AMBER : '#565E6E'} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
                <Text style={[st.trayVaciarText, vaciarConfirm && { color: AMBER }]}>{vaciarConfirm ? '¿Confirmar?' : 'Vaciar'}</Text>
              </Touchable>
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
                  <Touchable style={st.trayRemoveBtn} onPress={() => setTray(prev => prev.filter((_, idx) => idx !== i))} hitSlop={6}>
                    <Text style={{ fontSize: 13, color: '#565E6E' }}>✕</Text>
                  </Touchable>
                </View>
              ))}

              {/* Total */}
              <View style={st.trayTotalRow}>
                <Text style={st.trayTotalLabel}>TOTAL</Text>
                <Text style={st.trayTotalVal}>{fmtNum(trayKcal)} kcal · <Text style={{ color: colors.ok }}>{fmtNum(trayProt)}g prot</Text></Text>
              </View>

              {/* Accordion: GUARDAR EN LO DE SIEMPRE */}
              <Touchable style={st.accordionHeader} onPress={() => { if (!traySaveOpen) { setTraySaveOpen(true); setTraySaveLabel(getLabelByHour()); } else { setTraySaveOpen(false); } }}>
                <Svg width={16} height={16} viewBox="0 0 24 24">
                  <Polygon points="12,2 15,9 22,9.5 17,14 18.5,21 12,17.5 5.5,21 7,14 2,9.5 9,9" fill={traySaveOpen ? AMBER : 'none'} stroke={traySaveOpen ? AMBER : '#565E6E'} strokeWidth={2} strokeLinejoin="round" />
                </Svg>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text style={st.accordionTitle}>GUARDAR EN LO DE SIEMPRE</Text>
                  <Text style={st.accordionSub}>{traySaveOpen ? (traySaveLabel === 'Otro' ? (traySaveCustom || 'Otro') : traySaveLabel) : 'Sin guardar'}</Text>
                </View>
                <Text style={{ color: '#565E6E', fontSize: 14 }}>{traySaveOpen ? '‹' : '›'}</Text>
              </Touchable>

              {traySaveOpen && (
                <View style={st.accordionBody}>
                  <View style={st.chipsWrap}>
                    {TRAY_LABELS.map(label => {
                      const sel = traySaveLabel === label;
                      return (
                        <Touchable key={label} style={[st.chip, sel && st.chipActive]} onPress={() => { setTraySaveLabel(label); if (label !== 'Otro') setTraySaveCustom(''); }}>
                          <Text style={[st.chipText, sel && st.chipTextActive]}>{label}</Text>
                        </Touchable>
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
              <Touchable style={st.primaryBtn} onPress={registerTray}>
                <Text style={st.primaryBtnText}>Registrar todo · {fmtNum(trayKcal)} kcal · {fmtNum(trayProt)}g</Text>
              </Touchable>
            </View>
          </Animated.View>
        </View>
      </Modal>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════════════
  // RENDER: Main sheet (Hub / Search / AI)
  // ═══════════════════════════════════════════════════════════════════════════════
  return (
    <>
    <Modal visible={visible && !labelSheetVisible && !manualEntryOpen} animationType="slide" transparent>
      <View style={st.overlay}>
        <Pressable style={st.scrim} onPress={handleClose} />
        <Animated.View style={[st.sheet, { transform: [{ translateY: sheetTranslateY }], paddingBottom: Platform.OS === 'android' ? insets.bottom : 0 }]}>
          <View style={st.handleZone} {...panResponder.panHandlers}>
            <View style={st.handle} />
          </View>
          {/* Header: title + close (web only — native uses swipe/scrim) */}
          <View style={st.header}>
            <Text style={st.title}>Registrar</Text>
            {Platform.OS === 'web' ? (
              <Touchable style={st.closeBtn} onPress={handleClose} hitSlop={8}>
                <Text style={st.closeBtnX}>✕</Text>
              </Touchable>
            ) : <View style={{ width: 44 }} />}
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
              <Touchable onPress={() => { setQuery(''); setExpandedIdx(null); resetAI(); }} hitSlop={8}>
                <Text style={{ fontSize: 14, color: '#565E6E' }}>✕</Text>
              </Touchable>
            )}
            {/* Barcode scan icon — always visible, one tap to scan */}
              <Touchable onPress={() => { Keyboard.dismiss(); setBarcodeStep(isScannerAvailable() ? 'scanning' : 'manual_gtin'); }} hitSlop={8} style={st.scanIconBtn}>
                <Svg width={20} height={20} viewBox="0 0 24 24">
                  <Path d="M3 7V5a2 2 0 012-2h2M17 3h2a2 2 0 012 2v2M21 17v2a2 2 0 01-2 2h-2M7 21H5a2 2 0 01-2-2v-2" fill="none" stroke={colors.brandBlue} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                  <Path d="M7 12h10M7 8h2M7 16h2M15 8h2M15 16h2M11 8h2M11 16h2" fill="none" stroke={colors.brandBlue} strokeWidth={1.5} strokeLinecap="round" />
                </Svg>
              </Touchable>
            {/* Manual entry icon — opens LabelEntrySheet without barcode */}
              <Touchable onPress={() => { Keyboard.dismiss(); setManualEntryOpen(true); }} hitSlop={8} style={st.scanIconBtn}>
                <Svg width={20} height={20} viewBox="0 0 24 24">
                  <Path d="M12 20h9M16.5 3.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L16.5 3.5z" fill="none" stroke={colors.brandBlue} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                </Svg>
              </Touchable>
          </View>

          {/* ═══ TRAY BAR (below search) ═══ */}
          {trayMode && tray.length > 0 && !showTrayView && (
            <Touchable style={st.trayBar} onPress={() => setShowTrayView(true)}>
              <View style={st.trayBadge}><Text style={st.trayBadgeText}>{tray.length}</Text></View>
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text style={st.trayBarTitle}>{tray.length} en bandeja</Text>
                <Text style={st.trayBarSub}>{fmtNum(trayKcal)} kcal · {fmtNum(trayProt)}g prot</Text>
              </View>
              <Text style={st.trayBarArrow}>Ver →</Text>
            </Touchable>
          )}

          {/* ═══ BARCODE FLOW ═══ */}
          {/* Scanner renders as absolute fullscreen layer (not a separate Modal, to avoid iOS nested modal issues) */}
          {barcodeStep === 'manual_gtin' && (
            <ManualGtinEntry
              onSubmit={handleGtinResolved}
              onCancel={() => setBarcodeStep('idle')}
            />
          )}
          {barcodeStep === 'loading' && (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 60 }}>
              <ActivityIndicator size="large" color={colors.brand} />
              <Text style={{ fontSize: 13, color: colors.textMuted, marginTop: 12, fontFamily: 'Inter' }}>Buscando producto...</Text>
            </View>
          )}
          {barcodeStep === 'product_found' && barcodeProduct && (
            <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <ProductFoundCard
                productName={barcodeProduct.name}
                brand={barcodeProduct.brand}
                kcal100={barcodeProduct.kcal100}
                prot100={barcodeProduct.prot100}
                carb100={barcodeProduct.carb100}
                fat100={barcodeProduct.fat100}
                nutritionBase={barcodeProduct.nutritionBase}
                porcionDefaultG={barcodeProduct.porcionG}
                qualityMessage={barcodeProduct.qualityMessage}
                source={barcodeProduct.source}
                onRegister={handleBarcodeRegister}
                onClose={() => { setBarcodeProduct(null); setBarcodeStep('idle'); }}
                isFavorite={isEffectiveFav(`${barcodeProduct.name} · Estándar`)}
                onToggleFavorite={() => {
                  // Save with a NEUTRAL default quantity (100g/ml), not the product's
                  // serving size. Barcode products are always g/ml (never 'porcion'),
                  // so neutral is 100. Macros recomputed from per-100g source (exact).
                  const favGr = 100;
                  const favUnit = barcodeProduct.nutritionBase === '100ml' ? 'ml' : 'g';
                  const factor = favGr / 100;
                  toggleFav({
                    name: `${barcodeProduct.name} · Estándar`,
                    kcal: Math.round(barcodeProduct.kcal100 * factor),
                    prot: Math.round(barcodeProduct.prot100 * factor),
                    carb: Math.round(barcodeProduct.carb100 * factor),
                    fat: Math.round(barcodeProduct.fat100 * factor),
                    gr: favGr,
                    unit: favUnit,
                  });
                }}
              />
            </ScrollView>
          )}

          {/* ═══ CAMINO 1: HUB ═══ */}
          {barcodeStep === 'idle' && showHub && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* Quick-add: Azúcar + Aceite */}
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
                <Touchable
                  style={[st.quickCard, quickFlash === 'sugar' && st.quickCardFlash]}
                  onPress={() => handleQuickAdd('sugar')}
                >
                  <Text style={[st.quickTitle, quickFlash === 'sugar' && { color: colors.ok }]}>Azúcar 5g · <Text style={{ fontFamily: 'JetBrains Mono' }}>20 kcal</Text></Text>
                  <Text style={st.quickSub}>1 cuchara de té</Text>
                </Touchable>
                <Touchable
                  style={[st.quickCard, quickFlash === 'oil' && st.quickCardFlash]}
                  onPress={() => handleQuickAdd('oil')}
                >
                  <Text style={[st.quickTitle, quickFlash === 'oil' && { color: colors.ok }]}>Aceite 5ml · <Text style={{ fontFamily: 'JetBrains Mono' }}>44 kcal</Text></Text>
                  <Text style={st.quickSub}>1 cuchara de té</Text>
                </Touchable>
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
                    const displayName = parts[0] || item.name;
                    const prep = parts.length >= 2 && parts[1] !== 'Estándar' ? parts[1] : null;
                    return (
                      <View key={`fav-${idx}`} style={{ borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }}>
                        <View style={[st.row, { borderBottomWidth: 0 }]}>
                          <Touchable onPress={() => fav && removeFavorite(fav.id)} hitSlop={6}>
                            <Text style={[st.star, { color: AMBER }]}>★</Text>
                          </Touchable>
                          <Touchable style={st.rowContent} onPress={() => setExpandedIdx(isExpanded ? null : idx)}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={st.rowName}>{displayName}</Text>
                              <Text style={{ fontSize: 12, color: '#565E6E' }}>{isExpanded ? '▾' : '▸'}</Text>
                            </View>
                            {isCombo ? (
                              <Text style={st.rowMeta}>{fav!.items.length} alimentos · {fmtNum(item.kcal)} kcal · {fmtNum(item.prot)}g prot</Text>
                            ) : (
                              <Text style={st.rowMeta}>{unitSuffix(item.gr, item.unit)} · {fmtNum(item.kcal)} kcal · {fmtNum(item.prot)}g prot</Text>
                            )}
                          </Touchable>
                          {/* Edit quantity icon — only for single items (not combos) */}
                          {!isCombo && (
                            <Touchable
                              style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
                              onPress={() => {
                                // Derive macros per 100g from absolute values (rule of three)
                                const gr = item.gr || 1; // guard division by zero
                                const kcal100 = Math.round(item.kcal / gr * 100);
                                const prot100 = Math.round(item.prot / gr * 1000) / 10;
                                const carb100 = Math.round(item.carb / gr * 1000) / 10;
                                const fat100 = Math.round(item.fat / gr * 1000) / 10;
                                // Open paso 2c with favorite data
                                Keyboard.dismiss();
                                setSelectedTipoSubtipo({ tipo: 'Favorito', subtipo: displayName });
                                setPreparaciones([]);
                                setSelectedPrep({
                                  id: `fav-${idx}`,
                                  preparacion: prep || 'Estándar',
                                  unidad: item.unit || 'g',
                                  porcion_default_g: gr,
                                  kcal100, prot100, carb100, fat100,
                                  ingredientes: '',
                                });
                                setRegAmount(String(gr));
                              }}
                            >
                              <Svg width={14} height={14} viewBox="0 0 24 24">
                                <Path d="M12 20h9M16.5 3.5a2.121 2.121 0 113 3L7 19l-4 1 1-4L16.5 3.5z" fill="none" stroke={colors.brandBlue} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                              </Svg>
                            </Touchable>
                          )}
                          <Touchable style={trayMode ? st.addBtnOutline : st.addBtn} onPress={async () => {
                            if (isCombo && fav) {
                              if (trayMode) {
                                fav.items.forEach(i => setTray(prev => [...prev, i]));
                              } else {
                                const favResult = await onAddFood(fav.name, item.kcal, item.prot, item.carb, item.fat, item.gr, fav.items);
                                if (favResult === false) { showToast(SAVE_FAILED_MSG); return; } // No cerrar: el usuario reintenta.
                                onAddToHistory(fav.name, item.kcal, item.prot, item.carb, item.fat, item.gr);
                                handleClose();
                              }
                            } else {
                              addItem(item.name, item.kcal, item.prot, item.carb, item.fat, item.gr, item.unit);
                            }
                          }}>
                            <Text style={trayMode ? st.addBtnTextOutline : st.addBtnText}>+</Text>
                          </Touchable>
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
                              const subName = subParts[0] || sub.name;
                              const subPrep = subParts.length >= 2 && subParts[1] !== 'Estándar' ? subParts[1] : null;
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
              <Touchable
                style={trayMode ? st.trayToggleActive : st.trayToggle}
                onPress={() => {
                  const next = !trayMode;
                  setTrayMode(next);
                }}
              >
                <Text style={trayMode ? st.trayToggleTextActive : st.trayToggleText}>
                  {trayMode ? '✓ Registro múltiple activado' : '+ Registra tus comidas frecuentes (desayuno, almuerzo, batidos, etc.)'}
                </Text>
              </Touchable>
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2: RESULTADOS (Tipo-Subtipo pairs) ═══ */}
          {barcodeStep === 'idle' && showResults && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              {/* DB results: Tipo - Subtipo */}
              {dbResults.length > 0 && (
                <View>
                  <Text style={st.sectionLabel}>ALIMENTOS</Text>
                  {dbResults.map((item, idx) => (
                    <Touchable key={`db-${idx}`} style={st.row} onPress={() => {
                      Keyboard.dismiss();
                      const preps = getPreparaciones(item.tipo, item.subtipo);
                      setSelectedTipoSubtipo({ tipo: item.tipo, subtipo: item.subtipo });
                      setPreparaciones(preps);
                      setUserFoodOriginId(null);
                      if (preps.length === 1) {
                        // Only one prep → skip step 2, go to register
                        setSelectedPrep(preps[0]);
                        setRegAmount(String(preps[0].porcion_default_g));
                      }
                    }}>
                      <View style={st.rowContent}>
                        <Text style={st.rowName}>{item.subtipo}</Text>
                        <Text style={st.rowMeta}>{item.preparaciones} {item.preparaciones !== 1 ? 'preparaciones' : 'preparación'}</Text>
                      </View>
                      <Text style={{ fontSize: 16, color: '#565E6E' }}>›</Text>
                    </Touchable>
                  ))}
                </View>
              )}
              {/* User's own foods (structured, from user_foods table) */}
              {userFoodResults.length > 0 && (
                <View style={{ marginTop: dbResults.length > 0 ? 14 : 0 }}>
                  <Text style={st.sectionLabel}>MIS ALIMENTOS</Text>
                  {userFoodResults.map((uf) => {
                    const kcalPortion = Math.round(uf.kcal100 * uf.porcion_default_g / 100);
                    const protPortion = Math.round(uf.prot100 * uf.porcion_default_g / 100);
                    return (
                      <Touchable key={uf.id} style={st.row} onPress={() => {
                        // Open paso 2c (quantity selector) with this user food's data
                        Keyboard.dismiss();
                        setSelectedTipoSubtipo({ tipo: uf.tipo || 'Preparación', subtipo: uf.subtipo });
                        setPreparaciones([]);
                        setSelectedPrep({
                          id: uf.id,
                          preparacion: uf.preparacion || 'Estándar',
                          unidad: uf.nutrition_base === '100ml' ? 'ml' : 'g',
                          porcion_default_g: uf.porcion_default_g,
                          kcal100: uf.kcal100,
                          prot100: uf.prot100,
                          carb100: uf.carb100,
                          fat100: uf.fat100,
                          ingredientes: '',
                        });
                        setRegAmount(String(uf.porcion_default_g));
                        setUserFoodOriginId(uf.id);
                      }}>
                        <View style={st.rowContent}>
                          <Text style={st.rowName}>{uf.subtipo}{uf.marca ? ` (${uf.marca})` : ''}</Text>
                          <Text style={st.rowMeta}>{uf.porcion_default_g}{uf.nutrition_base === '100ml' ? ' ml' : 'g'} · {kcalPortion} kcal · {protPortion}g prot{uf.origen === 'label' ? ' · ✓' : ''}</Text>
                        </View>
                        <Text style={{ fontSize: 16, color: '#565E6E' }}>›</Text>
                      </Touchable>
                    );
                  })}
                </View>
              )}
              {/* AI estimation — always visible below results when user has typed */}
              {query.trim().length > 1 && (
                <Touchable style={[st.aiButton, dbResults.length === 0 && personalResults.length === 0 && userFoodResults.length === 0 && st.aiButtonHighlight]} onPress={handleEstimateAI} disabled={aiLoading}>
                  {aiLoading ? <ActivityIndicator size="small" color={colors.brand} /> : (<><BrandIsotipo size={16} /><Text style={st.aiButtonText}>{dbResults.length === 0 && personalResults.length === 0 && userFoodResults.length === 0 ? `Estimar '${query.trim()}' con IA` : '¿No está? Estimar con IA'}</Text></>)}
                </Touchable>
              )}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2b: PREPARACIONES ═══ */}
          {barcodeStep === 'idle' && showPrep && selectedTipoSubtipo && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Touchable onPress={() => { setSelectedTipoSubtipo(null); setPreparaciones([]); }} style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', fontFamily: 'Inter' }}>‹</Text>
              </Touchable>
              <Text style={st.sectionLabel}>{selectedTipoSubtipo.subtipo}</Text>
              <Text style={{ fontSize: 13, color: '#8A93A2', marginBottom: 14, fontFamily: 'Inter' }}>Elige la preparación</Text>
              {preparaciones.map((prep, idx) => {
                const m = calcMacros(prep, prep.porcion_default_g);
                return (
                  <Touchable key={prep.id} style={[st.row, { borderBottomWidth: idx < preparaciones.length - 1 ? 1 : 0, borderBottomColor: 'rgba(255,255,255,0.06)' }]} onPress={() => { Keyboard.dismiss(); setSelectedPrep(prep); setRegAmount(String(prep.porcion_default_g)); }}>
                    <View style={st.rowContent}>
                      <Text style={st.rowName}>{prep.preparacion}</Text>
                      <Text style={st.rowMeta}>{prep.porcion_default_g}{prep.unidad === 'ml' ? ' ml' : 'g'} · {fmtNum(m.kcal)} kcal · {fmtNum(m.prot)}g prot</Text>
                      {prep.tipo_valor === 'estimado' && (
                        <Text style={{ fontSize: 11, color: colors.textFaint, marginTop: 3, fontFamily: 'Inter' }}>Valor estimado según receta estándar</Text>
                      )}
                    </View>
                    <Text style={{ fontSize: 16, color: '#565E6E' }}>›</Text>
                  </Touchable>
                );
              })}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* ═══ CAMINO 2c: REGISTRO (cantidad + macros) ═══ */}
          {barcodeStep === 'idle' && showRegister && selectedPrep && selectedTipoSubtipo && (
            <ScrollView style={st.body} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Touchable onPress={() => { setSelectedPrep(null); setRegAmount(''); if (preparaciones.length === 0) setSelectedTipoSubtipo(null); setUserFoodOriginId(null); }} style={{ marginBottom: 14 }}>
                <Text style={{ fontSize: 13, color: colors.brand, fontWeight: '600', fontFamily: 'Inter' }}>‹</Text>
              </Touchable>
              <Text style={{ fontSize: 20, fontWeight: '700', color: '#EEF1F5', marginBottom: 4, fontFamily: 'Inter' }}>{selectedTipoSubtipo.subtipo}</Text>
              <Text style={{ fontSize: 14, color: '#8A93A2', marginBottom: 20, fontFamily: 'Inter' }}>{selectedPrep.preparacion}</Text>

              {/* Ingredientes */}
              {selectedPrep.ingredientes ? (
                <Text style={{ fontSize: 12, color: '#565E6E', marginBottom: 16, fontFamily: 'Inter' }}>Contiene: {selectedPrep.ingredientes}</Text>
              ) : null}

              {/* Amount input + Portions */}
              {/* Wrappers are Pressable so tapping the label/padding (RN Web dead zone) focuses the input */}
              <View style={{ flexDirection: 'row', gap: 12, marginBottom: 20 }}>
                <Pressable style={{ flex: 1 }} onPress={() => gramsInputRef.current?.focus()}>
                  <Text style={st.sectionLabel}>{selectedPrep.unidad === 'ml' ? 'ML' : 'GRAMOS'}</Text>
                  <TextInput
                    ref={gramsInputRef}
                    style={{ backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, height: 50, color: '#EEF1F5', fontSize: 18, fontWeight: '700', fontFamily: 'JetBrains Mono', textAlign: 'center' }}
                    value={regAmount}
                    onChangeText={setRegAmount}
                    keyboardType="numeric"
                    selectTextOnFocus
                  />
                </Pressable>
                <Pressable style={{ flex: 1 }} onPress={() => portionsInputRef.current?.focus()}>
                  <Text style={st.sectionLabel}>PORCIONES</Text>
                  <TextInput
                    ref={portionsInputRef}
                    style={{ backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 14, height: 50, color: '#EEF1F5', fontSize: 18, fontWeight: '700', fontFamily: 'JetBrains Mono', textAlign: 'center' }}
                    value={regAmount ? String(Math.round((parseInt(regAmount) || 0) / selectedPrep.porcion_default_g * 10) / 10) : '1'}
                    onChangeText={(v) => {
                      const portions = parseFloat(v.replace(',', '.')) || 0;
                      setRegAmount(String(Math.round(portions * selectedPrep.porcion_default_g)));
                    }}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                  />
                  <Text style={{ fontSize: 10, color: colors.textFaint, fontFamily: 'Inter', textAlign: 'center', marginTop: 4 }} maxFontSizeMultiplier={1.2}>1 porción = {selectedPrep.porcion_default_g}{selectedPrep.unidad === 'ml' ? ' ml' : 'g'}</Text>
                </Pressable>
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
                <Touchable style={[st.primaryBtn, { flex: 1 }]} onPress={() => {
                  Keyboard.dismiss();
                  const g = parseInt(regAmount) || selectedPrep.porcion_default_g;
                  const m = calcMacros(selectedPrep, g);
                  const name = `${selectedTipoSubtipo.subtipo} · ${selectedPrep.preparacion} · ${g}${selectedPrep.unidad === 'ml' ? ' ml' : 'g'}`;
                  // portion_size_g: tamaño de una porción, para derivar "N porciones" en HOY.
                  addItem(name, m.kcal, Math.round(m.prot), Math.round(m.carb), Math.round(m.fat), g, selectedPrep.unidad === 'ml' ? 'ml' : undefined, selectedPrep.porcion_default_g || null);
                  // Reset
                  setSelectedTipoSubtipo(null); setPreparaciones([]); setSelectedPrep(null); setRegAmount(''); setUserFoodOriginId(null);
                }}>
                  <Text style={st.primaryBtnText}>Agregar</Text>
                </Touchable>
              </View>
              {/* ★ Guardar en lo de siempre */}
              {(() => {
                const g = parseInt(regAmount) || selectedPrep.porcion_default_g;
                const favUnit = selectedPrep.unidad === 'ml' ? 'ml' : 'g';
                const favName = `${selectedTipoSubtipo.subtipo} · ${selectedPrep.preparacion}`;
                const isFav = isEffectiveFav(favName) || isEffectiveFav(`${favName} · ${g}g`) || isEffectiveFav(`${favName} · ${g} ml`);
                return (
                  <Touchable style={st.favRegisterRow} onPress={() => {
                    // Save with a NEUTRAL default quantity, not the current registration amount.
                    // g/ml → 100; porcion → one portion (porcion_default_g). Macros are
                    // recomputed at that neutral quantity from the per-100g source (exact here).
                    const favGr = selectedPrep.unidad === 'porcion' ? selectedPrep.porcion_default_g : 100;
                    const fm = calcMacros(selectedPrep, favGr);
                    toggleFav({ name: favName, kcal: fm.kcal, prot: Math.round(fm.prot), carb: Math.round(fm.carb), fat: Math.round(fm.fat), gr: favGr, unit: favUnit });
                  }}>
                    <Text style={{ fontSize: 18, color: isFav ? AMBER : '#565E6E', transform: [{ scale: isFav ? 1.15 : 1 }] }}>★</Text>
                    <Text style={{ fontSize: 13, color: '#8A93A2', fontFamily: 'Inter' }}>
                      {isFav ? 'En lo de siempre' : 'Guardar en lo de siempre'}
                    </Text>
                  </Touchable>
                );
              })()}

              {/* Delete from MIS ALIMENTOS — only for user foods */}
              {userFoodOriginId && selectedPrep && (
                <Touchable style={{ paddingVertical: 14, alignItems: 'center' }} onPress={() => {
                  setDeleteTarget({ id: userFoodOriginId, name: selectedTipoSubtipo!.subtipo });
                }}>
                  <Text style={{ fontSize: 13, fontWeight: '600', color: colors.brand, fontFamily: 'Inter' }}>Eliminar de mis alimentos</Text>
                </Touchable>
              )}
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
                  <Touchable style={st.aiRetryBtn} onPress={handleEstimateAI}><Text style={st.aiRetryText}>Reintentar</Text></Touchable>
                </View>
              )}
              {/* Questions */}
              {aiQuestions.length > 0 && !aiEstimate && (
                <View>
                  {aiQuestions.map(q => (
                    <View key={q.id} style={st.questionGroup}>
                      <Text style={st.questionLabel}>{q.label.toUpperCase()}</Text>
                      <View style={st.chipsWrap}>
                        {q.options.map(opt => (<Touchable key={opt} style={[st.chip, aiAnswers[q.id] === opt && st.chipActive]} onPress={() => setAiAnswers(p => ({ ...p, [q.id]: opt }))}><Text style={[st.chipText, aiAnswers[q.id] === opt && st.chipTextActive]}>{opt}</Text></Touchable>))}
                      </View>
                    </View>
                  ))}
                  <Touchable style={[st.primaryBtn, (!allQAnswered || aiLoading) && { opacity: 0.5 }]} onPress={handleAiSubmit} disabled={!allQAnswered || aiLoading}>
                    {aiLoading ? <ActivityIndicator color="#fff" /> : <Text style={st.primaryBtnText}>Estimar</Text>}
                  </Touchable>
                </View>
              )}
              {/* Estimate result */}
              {aiEstimate && (
                <View>
                  {/* Assumptions banner */}
                  <View style={st.assumptionRow}>
                    <Svg width={14} height={14} viewBox="0 0 14 14"><Polygon points="7,1 13,12 1,12" fill="none" stroke="#5B92E8" strokeWidth={1.4} strokeLinejoin="round" /><Line x1={7} y1={5} x2={7} y2={8} stroke="#5B92E8" strokeWidth={1.4} strokeLinecap="round" /><Circle cx={7} cy={10} r={0.7} fill="#5B92E8" /></Svg>
                    <Text style={st.assumptionText}>{aiAssumptions || 'Porción estándar'}</Text>
                    <Touchable onPress={() => setShowAdjust(!showAdjust)} hitSlop={8}><Text style={st.adjustLink}>{showAdjust ? 'Cerrar' : 'Ajustar ›'}</Text></Touchable>
                  </View>
                  {showAdjust && (
                    <View style={{ marginBottom: 14 }}>
                      {/* Re-show clarification questions if available */}
                      {aiQuestions.length > 0 && (
                        <View style={{ marginBottom: 10 }}>
                          {aiQuestions.map(q => (<View key={`adj-${q.id}`} style={st.questionGroup}><Text style={st.questionLabel}>{q.label.toUpperCase()}</Text><View style={st.chipsWrap}>{q.options.map(opt => (<Touchable key={opt} style={[st.chip, aiAnswers[q.id] === opt && st.chipActive]} onPress={() => setAiAnswers(p => ({ ...p, [q.id]: opt }))}><Text style={[st.chipText, aiAnswers[q.id] === opt && st.chipTextActive]}>{opt}</Text></Touchable>))}</View></View>))}
                          <Touchable style={[st.secondaryBtn, aiLoading && { opacity: 0.5 }]} onPress={handleAiSubmit} disabled={aiLoading}>{aiLoading ? <ActivityIndicator color="#A8B0BD" size="small" /> : <Text style={st.secondaryBtnText}>Recalcular</Text>}</Touchable>
                        </View>
                      )}
                      {/* Editable macro fields */}
                      <Text style={st.questionLabel}>AJUSTAR VALORES</Text>
                      <View style={{ gap: 8 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ width: 50, fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }}>KCAL</Text>
                          <TextInput style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 10, height: 38, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700' }} value={String(aiEstimate.kcal)} onChangeText={v => { setAiEstimate({ ...aiEstimate, kcal: parseInt(v) || 0 }); setAiUserAdjusted(true); }} keyboardType="numeric" />
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ width: 50, fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }}>PROT</Text>
                          <TextInput style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 10, height: 38, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700' }} value={String(aiEstimate.protein)} onChangeText={v => { setAiEstimate({ ...aiEstimate, protein: parseInt(v) || 0 }); setAiUserAdjusted(true); }} keyboardType="numeric" />
                          <Text style={{ fontSize: 11, color: colors.textFaint }}>g</Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ width: 50, fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }}>CARB</Text>
                          <TextInput style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 10, height: 38, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700' }} value={String(aiEstimate.carbs)} onChangeText={v => { setAiEstimate({ ...aiEstimate, carbs: parseInt(v) || 0 }); setAiUserAdjusted(true); }} keyboardType="numeric" />
                          <Text style={{ fontSize: 11, color: colors.textFaint }}>g</Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          <Text style={{ width: 50, fontSize: 11, color: colors.textFaint, fontFamily: 'JetBrains Mono' }}>GRASA</Text>
                          <TextInput style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 10, height: 38, paddingHorizontal: 12, color: colors.textPrimary, fontSize: 15, fontFamily: 'JetBrains Mono', fontWeight: '700' }} value={String(aiEstimate.fat)} onChangeText={v => { setAiEstimate({ ...aiEstimate, fat: parseInt(v) || 0 }); setAiUserAdjusted(true); }} keyboardType="numeric" />
                          <Text style={{ fontSize: 11, color: colors.textFaint }}>g</Text>
                        </View>
                      </View>
                    </View>
                  )}
                  {/* Macro card — all 4 values, editable */}
                  <View style={st.macroCard}>
                    {/* Title: what the AI understood */}
                    <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter', marginBottom: 2 }}>
                      {aiEstimate.subtipo || query.trim()}
                    </Text>
                    {aiEstimate.preparacion && aiEstimate.preparacion !== 'Estándar' && (
                      <Text style={{ fontSize: 13, color: colors.textSecondary, fontFamily: 'Inter', marginBottom: 8 }}>
                        {aiEstimate.preparacion}
                      </Text>
                    )}
                    <Text style={st.macroCardLabel}>PORCIÓN ESTIMADA · {aiEstimate.grams}{aiEstimate.unit === 'ml' ? ' ml' : 'g'}</Text>
                    <View style={{ flexDirection: 'row', gap: 5, marginTop: 8 }}>
                      <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{fmtNum(aiEstimate.kcal)}</Text>
                        <Text style={{ fontSize: 8, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: colors.textFaint, marginTop: 2 }}>KCAL</Text>
                      </View>
                      <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.ok, fontFamily: 'JetBrains Mono' }}>{fmtNum(aiEstimate.protein)}g</Text>
                        <Text style={{ fontSize: 8, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: colors.textFaint, marginTop: 2 }}>PROT</Text>
                      </View>
                      <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{fmtNum(aiEstimate.carbs)}g</Text>
                        <Text style={{ fontSize: 8, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: colors.textFaint, marginTop: 2 }}>CARB</Text>
                      </View>
                      <View style={{ flex: 1, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 10, padding: 8, alignItems: 'center' }}>
                        <Text style={{ fontSize: 15, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>{fmtNum(aiEstimate.fat)}g</Text>
                        <Text style={{ fontSize: 8, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.5, color: colors.textFaint, marginTop: 2 }}>GRASA</Text>
                      </View>
                    </View>
                  </View>
                  {/* Estimation badge */}
                  <Text style={{ fontSize: 11, color: colors.textMuted, fontFamily: 'Inter', textAlign: 'center', marginBottom: 12 }}>
                    Estimado — no verificado
                  </Text>
                  {/* Save to "mis alimentos" toggle — default ON, tap to opt out */}
                  <Touchable style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4, marginBottom: 10 }} onPress={() => setSaveAiToMyFoods(v => !v)}>
                    <View style={{ width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, borderColor: saveAiToMyFoods ? colors.brand : colors.textFaint, backgroundColor: saveAiToMyFoods ? colors.brand : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {saveAiToMyFoods && <Text style={{ fontSize: 12, color: '#fff', fontWeight: '700' }}>✓</Text>}
                    </View>
                    <Text style={{ fontSize: 14, color: colors.textSecondary, fontFamily: 'Inter' }}>Guardar en mis alimentos</Text>
                  </Touchable>
                  {/* CTA: Agregar full-width */}
                  <Touchable style={st.primaryBtn} onPress={() => {
                    // Build name from structured fields, same format as catalog
                    const est = aiEstimate;
                    const aiSubtipo = est.subtipo || query.trim();
                    const aiPrep = est.preparacion || 'Estándar';
                    const aiName = `${aiSubtipo} · ${aiPrep} · ${aiEstimate.grams}${aiEstimate.unit === 'ml' ? ' ml' : 'g'}`;
                    addItem(aiName, aiEstimate.kcal, aiEstimate.protein, aiEstimate.carbs, aiEstimate.fat, aiEstimate.grams, aiEstimate.unit || undefined);
                    // Save to "mis alimentos" only if the toggle is on. tipo may be
                    // null: upsertFood accepts it (validates only if present) and
                    // triggers background classification. The old `if (aiEstimate.tipo)`
                    // gate silently dropped unclassified foods — removed; the toggle
                    // is now the only criterion.
                    if (saveAiToMyFoods) {
                      upsertFood({
                        tipo: aiEstimate.tipo ?? null, subtipo: aiEstimate.subtipo || query.trim(),
                        preparacion: aiEstimate.preparacion || 'Estándar', marca: aiEstimate.marca || null,
                        porcion_default_g: aiEstimate.grams, kcal100: aiEstimate.kcal100 || Math.round(aiEstimate.kcal / aiEstimate.grams * 100),
                        prot100: aiEstimate.prot100 || Math.round(aiEstimate.protein / aiEstimate.grams * 100),
                        carb100: aiEstimate.carb100 || Math.round(aiEstimate.carbs / aiEstimate.grams * 100),
                        fat100: aiEstimate.fat100 || Math.round(aiEstimate.fat / aiEstimate.grams * 100),
                        origen: aiUserAdjusted ? 'user_adjusted' : 'ai_estimate',
                        nutrition_base: aiEstimate.unit === 'ml' ? '100ml' : '100g',
                      });
                    }
                  }}>
                    <Text style={st.primaryBtnText}>Agregar</Text>
                  </Touchable>
                  {/* "Tengo el envase" action */}
                  <Touchable style={{ marginTop: 10, paddingVertical: 10, alignItems: 'center' }} onPress={() => {
                    const est = aiEstimate;
                    setLabelPrefill({
                      tipo: est.tipo || 'Preparación',
                      subtipo: est.subtipo || query.trim(),
                      preparacion: est.preparacion || 'Estándar',
                      marca: est.marca || null,
                    });
                    setLabelSheetVisible(true);
                  }}>
                    <Text style={{ fontSize: 13, color: colors.brandBlue, fontFamily: 'Inter', fontWeight: '600' }}>
                      Tengo el envase, ingresar datos reales
                    </Text>
                  </Touchable>
                  {/* Secondary links: ★ Fijar · Cancelar */}
                  <View style={st.aiSecondaryRow}>
                    <Touchable onPress={() => {
                      const est = aiEstimate;
                      const favSubtipo = est.subtipo || query.trim();
                      const favPrep = est.preparacion || 'Estándar';
                      const favName = `${favSubtipo} · ${favPrep}`;
                      // Save with a NEUTRAL default quantity (100), not the estimate's grams.
                      // AI estimates are always g/ml (never 'porcion'), so neutral is 100.
                      // NOTE ON PRECISION (do not "fix" this thinking it's a bug): unlike the
                      // catalog and barcode paths, the AI estimate only gives ABSOLUTE macros
                      // for est.grams — there is no exact per-100g source. Rescaling to 100
                      // here (macro / grams * 100) amplifies the estimate's own rounding
                      // (e.g. a 30g estimate is multiplied by 3.33). The per-100g value of an
                      // AI-created favorite is DERIVED and less precise than a catalog one by
                      // design; that is accepted, not a defect.
                      const favGr = 100;
                      const srcGr = aiEstimate.grams > 0 ? aiEstimate.grams : 100; // guard div-by-zero
                      const factor = favGr / srcGr;
                      toggleFav({
                        name: favName,
                        kcal: Math.round(aiEstimate.kcal * factor),
                        prot: Math.round(aiEstimate.protein * factor),
                        carb: Math.round(aiEstimate.carbs * factor),
                        fat: Math.round(aiEstimate.fat * factor),
                        gr: favGr,
                        unit: aiEstimate.unit || 'g',
                      });
                      showToast('Fijado en lo de siempre', 1500);
                    }} hitSlop={8}>
                      <Text style={st.aiSecondaryLink}>★ Fijar en lo de siempre</Text>
                    </Touchable>
                    <Text style={st.aiSecondaryDot}>·</Text>
                    <Touchable onPress={() => { setAiEstimate(null); setAiQuestions([]); setShowAdjust(false); }} hitSlop={8}>
                      <Text style={st.aiSecondaryLink}>Cancelar</Text>
                    </Touchable>
                  </View>
                </View>
              )}
              <View style={{ height: Math.max(60, kbHeight) }} />
            </ScrollView>
          )}

          {/* Generic toast (centered) — tap to dismiss errors */}
          {toast && (
            <Touchable style={st.toastBox} onPress={() => setToast(null)}>
              <Text style={st.toastText}>{toast}</Text>
            </Touchable>
          )}

          {/* Delete user food confirmation dialog */}
          {deleteTarget && (
            <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', zIndex: 50, paddingHorizontal: 30 }}>
              <View style={{ backgroundColor: '#1A1F27', borderRadius: 16, padding: 20, width: '100%', maxWidth: 320 }}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter', marginBottom: 8 }}>¿Eliminar {deleteTarget.name}?</Text>
                <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', lineHeight: 19, marginBottom: 20 }}>Los registros anteriores no se verán afectados.</Text>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Touchable style={{ flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.06)', alignItems: 'center' }} onPress={() => setDeleteTarget(null)}>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textSecondary, fontFamily: 'Inter' }}>Cancelar</Text>
                  </Touchable>
                  <Touchable style={{ flex: 1, paddingVertical: 12, borderRadius: 10, backgroundColor: colors.brand, alignItems: 'center', opacity: deleteLoading ? 0.5 : 1 }} disabled={deleteLoading} onPress={async () => {
                    setDeleteLoading(true);
                    const ok = await deleteFood(deleteTarget.id);
                    setDeleteLoading(false);
                    if (ok) {
                      setDeleteTarget(null);
                      // Return to search results (close paso 2c)
                      setSelectedTipoSubtipo(null); setPreparaciones([]); setSelectedPrep(null); setRegAmount(''); setUserFoodOriginId(null);
                      showToast('Alimento eliminado', 2000);
                    } else {
                      showToast('No se pudo eliminar. Intenta de nuevo.');
                    }
                  }}>
                    {deleteLoading ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Eliminar</Text>}
                  </Touchable>
                </View>
              </View>
            </View>
          )}
        </Animated.View>
        {/* Barcode scanner — absolute fullscreen layer OVER the sheet (not a nested Modal) */}
        {barcodeStep === 'scanning' && (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 100, backgroundColor: '#000' }}>
            <BarcodeScannerView
              onScan={handleGtinResolved}
              onCancel={() => setBarcodeStep('idle')}
              onPermissionDenied={() => setBarcodeStep('manual_gtin')}
              onManualEntry={() => setBarcodeStep('manual_gtin')}
            />
          </View>
        )}
      </View>
    </Modal>

    {/* Label Entry Sheet (datos reales desde etiqueta) */}
    <LabelEntrySheet
      visible={labelSheetVisible}
      onClose={() => { setLabelSheetVisible(false); setBarcodeLabelGtin(undefined); setBarcodeLabelBrand(undefined); setBarcodeLabelNutrBase(undefined); setBarcodeOfflineMsg(undefined); }}
      prefill={labelPrefill}
      gtin={barcodeLabelGtin}
      brandPrefill={barcodeLabelBrand}
      nutritionBase={barcodeLabelNutrBase}
      offlineMessage={barcodeOfflineMsg}
      onSave={async (data) => {
        // Offline gate FIRST — before touching anything. If there's no network we
        // do NOT close the sheet, so the user keeps everything they typed (name,
        // macros, grams). The await only blocks the FAILURE path, where no Modal
        // is dismissed — so it can't collide with a close animation.
        const netState = await NetInfo.fetch();
        if (!(netState.isConnected && netState.isInternetReachable !== false)) {
          showToast('Sin conexión. No se pudo guardar el registro.');
          return;
        }

        // Calculate macros for the consumed portion, then clamp to valid ranges
        // (same clamps addItem applied — we bypass addItem to avoid a SECOND Modal
        // close; see below).
        const factor = data.gramos / 100;
        const { kcal, prot, carb, fat, gramos } = sanitizeMacros(
          data.kcal100 * factor, data.prot100 * factor, data.carb100 * factor, data.fat100 * factor, data.gramos,
        );
        // Unit comes from the sheet (prefilled from OFF nutritionBase, user-overridable).
        const labelUnit: 'g' | 'ml' = data.unit;
        const name = `${data.subtipo} · ${data.preparacion} · ${gramos}${labelUnit === 'ml' ? ' ml' : 'g'}`;

        // Close FIRST — prevents Modal dismiss race condition on iOS. We do NOT call
        // addItem here: addItem ends in handleClose(), which would be a SECOND close
        // stacked on top of dismissing this inner sheet → two nested UIKit Modal
        // transitions overlapping = the freeze. Instead we replicate handleBarcodeRegister:
        // register via onAddFood, then a SINGLE handleClose(). Do NOT re-introduce a
        // second setLabelSheetVisible(false)/close here.
        const labelResult = await onAddFood(name, kcal, prot, carb, fat, gramos, undefined, undefined, labelUnit, data.porcion_size_g_user);
        if (labelResult === false) { showToast(SAVE_FAILED_MSG); return; } // No cerrar: el usuario conserva lo que ingresó para reintentar.
        onAddToHistory(name, kcal, prot, carb, fat, gramos);
        commitPendingFav();
        trackEvent('food_registered', 'registrar', { name, kcal, source: data.gtin ? 'label_barcode' : 'label' });
        handleClose(); // single close — resets labelSheetVisible + barcode label state internally

        // Persist to user_foods AFTER close (only if the user kept the toggle on)
        if (!data.saveToMyFoods) return;
        const nutritionBase: '100g' | '100ml' = data.unit === 'ml' ? '100ml' : '100g';
        const persistPromise = data.gtin
          ? upsertFoodByGtin({
              gtin: data.gtin, tipo: null, subtipo: data.subtipo, preparacion: data.preparacion,
              marca: data.marca, porcion_default_g: data.porcion_default_g,
              kcal100: data.kcal100, prot100: data.prot100, carb100: data.carb100, fat100: data.fat100,
              origen: 'label', nutrition_base: nutritionBase,
            })
          : upsertFood({
              tipo: data.tipo, subtipo: data.subtipo, preparacion: data.preparacion,
              marca: data.marca, porcion_default_g: data.porcion_default_g,
              kcal100: data.kcal100, prot100: data.prot100, carb100: data.carb100, fat100: data.fat100,
              origen: 'label', nutrition_base: nutritionBase,
            });
        persistPromise.catch((err) => {
          captureError(err instanceof Error ? err : new Error(String(err)), {
            level: 'warning', tags: { source: 'label', action: 'post_close_persist' },
            extra: { gtin: data.gtin, subtipo: data.subtipo },
          });
        });
      }}
    />

    {/* Manual Entry Sheet (direct input, no barcode) */}
    {manualEntryOpen && <LabelEntrySheet
      visible={manualEntryOpen}
      onClose={() => setManualEntryOpen(false)}
      prefill={{ tipo: 'Preparación', subtipo: '', preparacion: 'Estándar', marca: null }}
      title="Ingresar alimento"
      onSearch={(q) => searchUserFoods(q).map(uf => ({ subtipo: uf.subtipo, marca: uf.marca, preparacion: uf.preparacion, kcal100: uf.kcal100, prot100: uf.prot100, carb100: uf.carb100, fat100: uf.fat100, porcion_default_g: uf.porcion_default_g }))}
      onSave={async (data) => {
        // Offline gate FIRST — before touching anything. If there's no network we
        // do NOT close the sheet, so the user keeps everything they typed (name,
        // macros, grams). In manual entry the user typed the most, so losing it
        // hurts more than losing a scan. The await only blocks the FAILURE path,
        // where no Modal is dismissed — so it can't collide with a close animation.
        const netState = await NetInfo.fetch();
        if (!(netState.isConnected && netState.isInternetReachable !== false)) {
          showToast('Sin conexión. No se pudo guardar el registro.');
          return;
        }

        const factor = data.gramos / 100;
        const { kcal, prot, carb, fat, gramos } = sanitizeMacros(
          data.kcal100 * factor, data.prot100 * factor, data.carb100 * factor, data.fat100 * factor, data.gramos,
        );
        // Normalize name: only Title Case + collapse (no word removal for user-written names)
        const normalizedName = normalizeManualName(data.subtipo);
        const unitSfx = data.unit === 'ml' ? ' ml' : 'g';
        const name = data.preparacion && data.preparacion !== 'Estándar'
          ? `${normalizedName} · ${data.preparacion} · ${gramos}${unitSfx}`
          : `${normalizedName} · ${gramos}${unitSfx}`;

        // Close FIRST — prevents Modal dismiss race condition on iOS. We do NOT call
        // addItem here: addItem ends in handleClose(), which would be a SECOND close
        // stacked on top of dismissing this inner sheet → two nested UIKit Modal
        // transitions overlapping = the freeze. Instead we replicate handleBarcodeRegister:
        // register via onAddFood, then a SINGLE handleClose(). Do NOT re-introduce a
        // second setManualEntryOpen(false)/close here.
        const manualResult = await onAddFood(name, kcal, prot, carb, fat, gramos, undefined, undefined, data.unit, data.porcion_size_g_user);
        if (manualResult === false) { showToast(SAVE_FAILED_MSG); return; } // No cerrar: el usuario conserva lo que ingresó para reintentar.
        onAddToHistory(name, kcal, prot, carb, fat, gramos);
        commitPendingFav();
        trackEvent('food_registered', 'registrar', { name, kcal, source: 'manual' });
        handleClose(); // single close — resets manualEntryOpen internally

        // Persist to user_foods AFTER close (only if the user kept the toggle on)
        if (!data.saveToMyFoods) return;
        upsertFood({
          tipo: null,
          subtipo: data.subtipo,
          preparacion: data.preparacion,
          marca: data.marca,
          porcion_default_g: data.porcion_default_g,
          kcal100: data.kcal100,
          prot100: data.prot100,
          carb100: data.carb100,
          fat100: data.fat100,
          origen: 'manual',
          nutrition_base: data.unit === 'ml' ? '100ml' : '100g',
        }).catch((err) => {
          captureError(err instanceof Error ? err : new Error(String(err)), {
            level: 'warning', tags: { source: 'manual_entry', action: 'post_close_persist' },
            extra: { subtipo: data.subtipo },
          });
        });
      }}
    />}

    </>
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
  handle: { width: 40, height: 5, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.18)', alignSelf: 'center' },
  handleZone: { width: '100%', height: 44, alignItems: 'center', justifyContent: 'center' },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { fontSize: 20, fontWeight: '700', color: '#EEF1F5', fontFamily: 'Inter' },
  closeBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#1B2029', alignItems: 'center', justifyContent: 'center' },
  closeBtnX: { fontSize: 17, color: '#8A93A2' },

  // Search
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 50, backgroundColor: '#0A0C10', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 14, paddingHorizontal: 14, marginBottom: 16 },
  searchFocused: { borderColor: '#2E7BE8' },
  searchInput: { flex: 1, fontSize: 15, color: '#EEF1F5', fontFamily: 'Inter' },
  scanIconBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: 'rgba(46,123,232,0.08)', alignItems: 'center', justifyContent: 'center' },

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
  barcodeButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderWidth: 1, borderColor: 'rgba(46,123,232,0.3)', backgroundColor: 'rgba(46,123,232,0.05)', borderRadius: 14, paddingVertical: 14 },
  barcodeButtonIcon: { fontSize: 18, color: colors.brandBlue },
  barcodeButtonText: { fontSize: 14, color: colors.brandBlue, fontFamily: 'Inter', fontWeight: '500' },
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
