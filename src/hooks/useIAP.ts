import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Platform } from 'react-native';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

// Product IDs from App Store Connect
const USER_PRODUCTS = ['crescen_pro_monthly', 'crescen_pro_coach_monthly'];
const NUTRI_PRODUCTS = ['crescen_nutri_starter_monthly', 'crescen_nutri_growth_monthly', 'crescen_nutri_pro_monthly'];

const PRODUCT_TO_PLAN: Record<string, { role: string; plan: string }> = {
  crescen_pro_monthly: { role: 'user', plan: 'pro' },
  crescen_pro_coach_monthly: { role: 'user', plan: 'coach' },
  crescen_nutri_starter_monthly: { role: 'nutritionist', plan: 'starter' },
  crescen_nutri_growth_monthly: { role: 'nutritionist', plan: 'growth' },
  crescen_nutri_pro_monthly: { role: 'nutritionist', plan: 'pro' },
};

export interface IAPProduct {
  productId: string;
  title: string;
  description: string;
  localizedPrice: string;
  price: string;
  currency: string;
}

export interface IAPDiagnostic {
  initResult: string;
  requestedSKUs: string[];
  productsFound: number;
  productDetails: string;
  fallbackResult: string;
  allIdsResult: string;
  error: string;
  purchaseFlow: string;
}

interface UseIAPReturn {
  available: boolean;
  products: IAPProduct[];
  loading: boolean;
  purchasing: boolean;
  error: string | null;
  diagnostic: IAPDiagnostic | null;
  purchase: (productId: string) => Promise<boolean>;
  restore: () => Promise<'restored' | 'none' | 'error'>;
}

/**
 * useIAP — iOS In-App Purchases via react-native-iap v14 + StoreKit 2.
 *
 * Flow:
 * 1. requestPurchase (fire-and-forget) → opens StoreKit sheet
 * 2. Poll validateReceipt(sku) every 2s to detect active subscription
 * 3. Get JWS via getTransactionJwsIOS → send to backend → activate plan
 */
export function useIAP(role: 'user' | 'nutritionist', onSuccess?: () => void): UseIAPReturn {
  const { user } = useAuth();
  const [available, setAvailable] = useState(false);
  const [products, setProducts] = useState<IAPProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<IAPDiagnostic | null>(null);

  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const validatingRef = useRef(false);

  // ─── INIT ───
  useEffect(() => {
    if (Platform.OS !== 'ios') { setAvailable(false); setLoading(false); return; }

    let iap: any = null;

    async function init() {
      const diag: IAPDiagnostic = {
        initResult: '', requestedSKUs: [], productsFound: 0,
        productDetails: '', fallbackResult: '', allIdsResult: '',
        error: '', purchaseFlow: '',
      };

      try {
        const RNIap = require('react-native-iap');
        iap = RNIap;

        const connection = await iap.initConnection();
        diag.initResult = String(connection);
        if (!connection) { diag.error = 'initConnection falsy'; setDiagnostic(diag); setLoading(false); return; }

        setAvailable(true);

        // Fetch products
        const skus = role === 'nutritionist' ? NUTRI_PRODUCTS : USER_PRODUCTS;
        diag.requestedSKUs = [...skus];

        const fetched = await iap.fetchProducts({ skus, type: 'subs' });
        diag.productsFound = fetched?.length ?? 0;
        diag.productDetails = JSON.stringify((fetched || []).map((p: any) => ({ id: p.id, price: p.displayPrice, title: p.title })));

        setProducts((fetched || []).map((p: any) => ({
          productId: p.id,
          title: p.title || p.displayName || p.id,
          description: p.description || '',
          localizedPrice: p.displayPrice || '',
          price: p.price != null ? String(p.price) : '0',
          currency: p.currency || 'CLP',
        })));
      } catch (e: any) {
        diag.error = `INIT: ${e?.code || ''} ${e?.message || JSON.stringify(e)}`;
        setAvailable(false);
      }

      setDiagnostic(diag);
      setLoading(false);
    }

    init();
    return () => {};
  }, [role]);

  // ─── Helper: send JWS to backend ───
  async function sendToBackend(productId: string, jws: string): Promise<boolean> {
    try {
      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/iap-validate-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ jws, productId }),
      });
      const data = await res.json();
      setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `backend: ${JSON.stringify(data).slice(0, 120)}` } : prev);

      if (data.ok) {
        setPurchasing(false);
        if (onSuccessRef.current) onSuccessRef.current();
        return true;
      } else {
        setError(data.error || 'Error validando');
        setPurchasing(false);
        return false;
      }
    } catch (e: any) {
      setError('Error de conexión');
      setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `EXCEPTION: ${e?.message}` } : prev);
      setPurchasing(false);
      return false;
    }
  }

  // ─── Helper: get JWS for a product ───
  async function getJWS(iap: any, productId: string): Promise<string | null> {
    // Try getTransactionJwsIOS first
    try {
      const jws = await iap.getTransactionJwsIOS(productId);
      if (jws) return jws;
    } catch {}
    // Fallback: latestTransactionIOS → purchaseToken
    try {
      const tx = await iap.latestTransactionIOS(productId);
      if (tx?.purchaseToken) return tx.purchaseToken;
    } catch {}
    return null;
  }

  // Track active poll interval so we can clear it on cancel
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ─── PURCHASE ───
  const purchase = useCallback(async (productId: string): Promise<boolean> => {
    if (!available || Platform.OS !== 'ios') return false;
    setError(null);
    setPurchasing(true);
    validatingRef.current = false;
    setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `0.purchase(${productId})` } : prev);

    let iap: any;
    try {
      iap = require('react-native-iap');
    } catch (e: any) {
      setError('IAP no disponible');
      setPurchasing(false);
      return false;
    }

    // Listen for cancel/error — clears polling immediately
    const errorSub = iap.purchaseErrorListener((e: any) => {
      if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
      if (e.code === 'E_USER_CANCELLED' || e.message?.includes('cancel') || e.message?.includes('Cancel')) {
        setDiagnostic(prev => prev ? { ...prev, purchaseFlow: 'CANCELLED' } : prev);
      } else {
        setError(e.message || 'Error en la compra');
        setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `ERROR: ${e.code} ${e.message}` } : prev);
      }
      setPurchasing(false);
      errorSub.remove();
    });

    // Request purchase — wrapped with global error catch
    try {
      setDiagnostic(prev => prev ? { ...prev, purchaseFlow: '1.requestPurchase...' } : prev);
      await Promise.race([
        iap.requestPurchase({ request: { ios: { sku: productId } }, type: 'subs' }),
        new Promise(resolve => setTimeout(resolve, 5000)),
      ]);
      setDiagnostic(prev => prev ? { ...prev, purchaseFlow: '2.sent → polling...' } : prev);
    } catch (e: any) {
      errorSub.remove();
      const msg = e?.message || e?.toString?.() || 'Unknown error';
      const code = e?.code || '';
      if (code === 'E_USER_CANCELLED' || msg.includes('cancel') || msg.includes('Cancel')) {
        setDiagnostic(prev => prev ? { ...prev, purchaseFlow: 'CANCELLED' } : prev);
      } else {
        setError(`Error IAP: ${msg.slice(0, 80)}`);
        setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `ERROR: [${code}] ${msg.slice(0, 100)}` } : prev);
      }
      setPurchasing(false);
      return false;
    }

    // Poll: wait for validateReceipt to confirm subscription is active
    let attempts = 0;
    pollRef.current = setInterval(async () => {
      if (validatingRef.current) return;
      attempts++;
      if (attempts > 30) {
        if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
        errorSub.remove();
        setPurchasing(false);
        setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `TIMEOUT ${attempts * 2}s` } : prev);
        return;
      }

      try {
        const result = await iap.validateReceipt(productId);
        if (result && result.isValid) {
          validatingRef.current = true;
          if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
          errorSub.remove();
          setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `3.active at poll ${attempts}` } : prev);

          const jws = await getJWS(iap, productId);
          if (jws) {
            setDiagnostic(prev => prev ? { ...prev, purchaseFlow: `4.JWS OK (${jws.length})` } : prev);
            await sendToBackend(productId, jws);
          } else {
            setError('No se pudo obtener transacción');
            setDiagnostic(prev => prev ? { ...prev, purchaseFlow: '4.FAIL: no JWS' } : prev);
            setPurchasing(false);
          }
        }
      } catch {
        // validateReceipt throws when not active — keep polling
      }
    }, 2000);

    return true;
  }, [available]);

  // ─── RESTORE ───
  const restore = useCallback(async (): Promise<'restored' | 'none' | 'error'> => {
    if (!available || Platform.OS !== 'ios') return 'none';
    setLoading(true);
    setError(null);

    try {
      const iap = require('react-native-iap');

      // Sync with App Store
      try { await iap.syncIOS(); } catch {}

      // Check products in REVERSE order (highest tier first)
      const allSkus = role === 'nutritionist'
        ? [...NUTRI_PRODUCTS].reverse()  // pro → growth → starter
        : [...USER_PRODUCTS].reverse();  // coach → pro

      let foundSku: string | null = null;
      for (const sku of allSkus) {
        try {
          const result = await iap.validateReceipt(sku);
          if (result && result.isValid) { foundSku = sku; break; }
        } catch {}
      }

      if (!foundSku) { setLoading(false); return 'none'; }

      const jws = await getJWS(iap, foundSku);
      if (!jws) { setError('No se pudo obtener recibo'); setLoading(false); return 'error'; }

      const session = (await supabase.auth.getSession()).data.session;
      const res = await fetch(`${SUPABASE_URL}/functions/v1/iap-validate-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ jws, productId: foundSku }),
      });
      const data = await res.json();
      setLoading(false);

      if (data.ok) { if (onSuccessRef.current) onSuccessRef.current(); return 'restored'; }
      else { setError(data.error || 'Error al restaurar'); return 'error'; }
    } catch (e: any) {
      setError('Error al restaurar compras');
      setLoading(false);
      return 'error';
    }
  }, [available, role]);

  return { available, products, loading, purchasing, error, diagnostic, purchase, restore };
}
