import { useState, useEffect, useCallback } from 'react';
import { Platform } from 'react-native';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { useAuth } from './useAuth';

// Product IDs from App Store Connect
const USER_PRODUCTS = ['crescen_pro_monthly', 'crescen_pro_coach_monthly'];
const NUTRI_PRODUCTS = ['crescen_nutri_starter_monthly', 'crescen_nutri_growth_monthly', 'crescen_nutri_pro_monthly'];

// Map product IDs to internal plan names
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

interface UseIAPReturn {
  available: boolean;
  products: IAPProduct[];
  loading: boolean;
  purchasing: boolean;
  error: string | null;
  purchase: (productId: string) => Promise<boolean>;
  restore: () => Promise<void>;
}

/**
 * Hook for In-App Purchases — only active on iOS.
 * On Android/web, returns available=false and all ops are no-ops.
 */
export function useIAP(role: 'user' | 'nutritionist'): UseIAPReturn {
  const { user } = useAuth();
  const [available, setAvailable] = useState(false);
  const [products, setProducts] = useState<IAPProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [purchasing, setPurchasing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only initialize on iOS
  useEffect(() => {
    if (Platform.OS !== 'ios') {
      setAvailable(false);
      setLoading(false);
      return;
    }

    let iap: any = null;

    async function init() {
      try {
        // Dynamic import — only resolved on iOS native builds
        const RNIap = require('react-native-iap');
        iap = RNIap;
        
        const connection = await iap.initConnection();
        if (!connection) { setLoading(false); return; }
        
        setAvailable(true);

        // Fetch products based on role
        const productIds = role === 'nutritionist' ? NUTRI_PRODUCTS : USER_PRODUCTS;
        const fetchedProducts = await iap.getSubscriptions({ skus: productIds });

        setProducts(fetchedProducts.map((p: any) => ({
          productId: p.productId,
          title: p.title || p.productId,
          description: p.description || '',
          localizedPrice: p.localizedPrice || `$${p.price}`,
          price: p.price || '0',
          currency: p.currency || 'CLP',
        })));
      } catch (e: any) {
        console.error('IAP init error:', e);
        setAvailable(false);
      }
      setLoading(false);
    }

    init();

    return () => {
      if (iap) {
        try { iap.endConnection(); } catch {}
      }
    };
  }, [role]);

  // Listen for purchase updates (iOS)
  useEffect(() => {
    if (Platform.OS !== 'ios' || !available) return;

    let purchaseListener: any = null;
    let errorListener: any = null;

    try {
      const iap = require('react-native-iap');

      purchaseListener = iap.purchaseUpdatedListener(async (purchase: any) => {
        if (!purchase.transactionReceipt) return;

        // Validate receipt on backend
        try {
          const session = (await supabase.auth.getSession()).data.session;
          const res = await fetch(`${SUPABASE_URL}/functions/v1/iap-validate-receipt`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session?.access_token || ''}`,
            },
            body: JSON.stringify({
              receipt: purchase.transactionReceipt,
              productId: purchase.productId,
            }),
          });

          const data = await res.json();
          if (data.ok) {
            // Finish the transaction
            await iap.finishTransaction({ purchase, isConsumable: false });
            setPurchasing(false);
          } else {
            setError(data.error || 'Error al validar compra');
            setPurchasing(false);
          }
        } catch (e: any) {
          setError('Error de conexión al validar');
          setPurchasing(false);
        }
      });

      errorListener = iap.purchaseErrorListener((e: any) => {
        if (e.code === 'E_USER_CANCELLED') {
          // User cancelled — not an error
          setPurchasing(false);
          return;
        }
        setError(e.message || 'Error en la compra');
        setPurchasing(false);
      });
    } catch {}

    return () => {
      if (purchaseListener) purchaseListener.remove();
      if (errorListener) errorListener.remove();
    };
  }, [available, user]);

  const purchase = useCallback(async (productId: string): Promise<boolean> => {
    if (!available || Platform.OS !== 'ios') return false;
    setError(null);
    setPurchasing(true);

    try {
      const iap = require('react-native-iap');
      await iap.requestSubscription({ sku: productId });
      // The purchaseUpdatedListener will handle the rest
      return true;
    } catch (e: any) {
      if (e.code !== 'E_USER_CANCELLED') {
        setError(e.message || 'Error al iniciar compra');
      }
      setPurchasing(false);
      return false;
    }
  }, [available]);

  const restore = useCallback(async () => {
    if (!available || Platform.OS !== 'ios') return;
    setLoading(true);
    try {
      const iap = require('react-native-iap');
      const purchases = await iap.getAvailablePurchases();

      // Validate each restored purchase
      for (const p of purchases) {
        if (p.transactionReceipt) {
          const session = (await supabase.auth.getSession()).data.session;
          await fetch(`${SUPABASE_URL}/functions/v1/iap-validate-receipt`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${session?.access_token || ''}`,
            },
            body: JSON.stringify({
              receipt: p.transactionReceipt,
              productId: p.productId,
            }),
          });
        }
      }
    } catch (e: any) {
      setError('Error al restaurar compras');
    }
    setLoading(false);
  }, [available]);

  return { available, products, loading, purchasing, error, purchase, restore };
}
