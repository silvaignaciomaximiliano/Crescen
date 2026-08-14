/**
 * Web stub for useIAP — IAP is only available on iOS.
 * This file is resolved by Metro/webpack for web platform.
 */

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

export function useIAP(_role: 'user' | 'nutritionist', _onSuccess?: () => void): UseIAPReturn {
  return {
    available: false,
    products: [],
    loading: false,
    purchasing: false,
    error: null,
    diagnostic: null,
    purchase: async () => false,
    restore: async () => 'none' as const,
  };
}
