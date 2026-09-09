import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, Platform, Linking, ActivityIndicator } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { colors } from '../theme';
import { authFetch } from '../lib/authFetch';
import { NutriPlan } from '../hooks/useNutriSubscription';
import { useIAP } from '../hooks/useIAP';
import { IAPPaywallButtons } from './IAPPaywallButtons';
import { captureError } from '../lib/sentry';
import { isNetworkError } from '../lib/isNetworkError';

interface NutriCheckoutScreenProps {
  onBack?: () => void;
  onTrialStarted: () => void;
  onStartTrial: () => Promise<void>;
  currentPlan?: NutriPlan | null;
  trialUsed?: boolean;
  onPurchaseSuccess?: () => void;
}

interface PlanInfo {
  plan: NutriPlan;
  name: string;
  price: number;
  patients: number;
  extra: number;
  popular?: boolean;
}

const PLANS: PlanInfo[] = [
  { plan: 'starter', name: 'Starter', price: 14990, patients: 5, extra: 1990 },
  { plan: 'growth', name: 'Growth', price: 29990, patients: 15, extra: 1590, popular: true },
  { plan: 'pro', name: 'Pro', price: 49990, patients: 40, extra: 1190 },
];

function fmtPrice(n: number): string {
  return '$' + n.toLocaleString('es-CL');
}

export function NutriCheckoutScreen({ onBack, onTrialStarted, onStartTrial, currentPlan, trialUsed, onPurchaseSuccess }: NutriCheckoutScreenProps) {
  const [loadingPlan, setLoadingPlan] = useState<NutriPlan | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<NutriPlan | null>(null);
  const iap = useIAP('nutritionist', onPurchaseSuccess);

  // IAP product ID map
  const planToIAPId: Record<NutriPlan, string> = {
    starter: 'crescen_nutri_starter_monthly',
    growth: 'crescen_nutri_growth_monthly',
    pro: 'crescen_nutri_pro_monthly',
  };

  const handleTrial = async () => {
    setTrialLoading(true);
    setError(null);
    try {
      await onStartTrial();
      onTrialStarted();
    } catch (e: any) {
      if (!isNetworkError(e)) captureError(e instanceof Error ? e : String(e), { level: 'warning', tags: { area: 'nutri_checkout', phase: 'trial_start' } });
      setError(e.message || 'Error al iniciar trial');
    }
    setTrialLoading(false);
  };

  const handleCheckout = async (plan: NutriPlan) => {
    // iOS: all purchases go through IAP, never external checkout
    if (Platform.OS === 'ios') return;

    if (Platform.OS !== 'web') {
      Linking.openURL('https://crescen.app/app');
      return;
    }

    setLoadingPlan(plan);
    setError(null);

    try {
      const res = await authFetch('/functions/v1/nutri-checkout', { body: { plan } });
      if (!res) { setError('Sesión expirada'); setLoadingPlan(null); return; }

      const data = await res.json();
      if (data.error) { setError(data.error); setLoadingPlan(null); return; }

      const url = data.checkout_url;
      if (url) {
        if (Platform.OS === 'web') {
          window.open(url, '_blank') || (window.location.href = url);
        } else {
          await WebBrowser.openBrowserAsync(url);
        }
      }
    } catch (e: any) {
      if (!isNetworkError(e)) captureError(e instanceof Error ? e : String(e), { level: 'warning', tags: { area: 'nutri_checkout', phase: 'checkout' } });
      setError(e.message || 'Error de conexión');
    }
    setLoadingPlan(null);
  };

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      {onBack && (
        <Pressable onPress={onBack} style={s.backBtn}>
          <Text style={s.backText}>‹</Text>
        </Pressable>
      )}

      <Text style={s.title}>Planes Nutricionista</Text>
      <Text style={s.subtitle}>Gestiona a tus pacientes con Crescen</Text>

      {/* Trial CTA */}
      {!trialUsed && (
        <Pressable
          style={[s.trialBtn, trialLoading && { opacity: 0.6 }]}
          onPress={handleTrial}
          disabled={trialLoading}
        >
          {trialLoading
            ? <ActivityIndicator color="#fff" />
            : <Text style={s.trialBtnText}>Empezar 14 días gratis</Text>
          }
        </Pressable>
      )}

      {/* Plan cards */}
      {PLANS.map((p) => {
        const isCurrentPlan = currentPlan === p.plan;
        const isLoading = loadingPlan === p.plan;
        const isSelected = selectedPlan === p.plan;
        const hasSelection = selectedPlan !== null;
        // On iOS: use StoreKit price if available, never hardcode
        const iapProduct = Platform.OS === 'ios' ? iap.products.find(ip => ip.productId === planToIAPId[p.plan]) : null;
        const displayPrice = iapProduct ? iapProduct.localizedPrice : fmtPrice(p.price);

        return (
          <Pressable
            key={p.plan}
            style={[
              s.planCard,
              // When nothing selected: show current (green) and popular (brand) borders
              !hasSelection && isCurrentPlan && s.planCardActive,
              !hasSelection && p.popular && !isCurrentPlan && s.planCardPopular,
              // When something is selected: only the selected gets brand border, rest go default
              hasSelection && isSelected && { borderColor: colors.brand, borderWidth: 2 },
              hasSelection && !isSelected && { borderColor: colors.border, borderWidth: 1 },
            ]}
            onPress={() => {
              if (!isCurrentPlan) setSelectedPlan(p.plan);
            }}
            disabled={isCurrentPlan || isLoading}
          >
            {p.popular && !hasSelection && <Text style={s.popularBadge}>Más popular</Text>}
            {isCurrentPlan && <Text style={s.currentBadge}>Plan actual</Text>}
            {hasSelection && isSelected && !isCurrentPlan && <Text style={[s.popularBadge, { color: colors.brand }]}>SELECCIONADO</Text>}

            <Text style={s.planName}>{p.name}</Text>
            <Text style={{ fontFamily: 'Inter', fontSize: 11, color: colors.textMuted, marginBottom: 4 }}>Suscripción mensual</Text>
            <Text style={[s.planPrice, isCurrentPlan && { color: colors.ok }]}>
              {displayPrice}
              <Text style={s.planPricePeriod}> /mes</Text>
            </Text>
            <Text style={s.planDetail}>Hasta {p.patients} pacientes</Text>
            <Text style={s.planExtra}>+{fmtPrice(p.extra)} por paciente adicional</Text>

            {isLoading && <ActivityIndicator color={colors.brand} style={{ marginTop: 12 }} />}
          </Pressable>
        );
      })}

      {error && <Text style={s.error}>{error}</Text>}

      {/* Payment buttons — shown when a plan is selected */}
      {selectedPlan && (
        Platform.OS === 'ios' ? (
          <View style={{ width: '100%', paddingHorizontal: 20 }}>
            <Pressable
              style={[{ height: 52, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }, (iap.purchasing || iap.products.length === 0) && { opacity: 0.5 }]}
              onPress={() => iap.purchase(planToIAPId[selectedPlan])}
              disabled={iap.purchasing || iap.products.length === 0}
            >
              <Text style={{ fontSize: 15, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>
                {iap.purchasing ? 'Procesando...' : `Suscribirse · ${iap.products.find(p => p.productId === planToIAPId[selectedPlan])?.localizedPrice || ''}/mes`}
              </Text>
            </Pressable>
            <Text style={{ fontSize: 11, color: '#565E6E', textAlign: 'center', marginTop: 10, fontFamily: 'Inter', lineHeight: 16 }}>
              {Platform.OS === 'ios'
                ? 'El pago se cargará a tu Apple ID al confirmar. Se renueva automáticamente salvo que canceles 24h antes del fin del período. Gestiona en Ajustes de tu Apple ID.'
                : 'Se renueva automáticamente. Cancela cuando quieras.'}
            </Text>
            {Platform.OS === 'ios' && (
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 8 }}>
                <Pressable onPress={() => Linking.openURL('https://crescen.app/terminos.html')}>
                  <Text style={{ fontSize: 11, color: '#A8B0BD', textDecorationLine: 'underline', fontFamily: 'Inter' }}>Términos de uso</Text>
                </Pressable>
                <Pressable onPress={() => Linking.openURL('https://crescen.app/privacidad.html')}>
                  <Text style={{ fontSize: 11, color: '#A8B0BD', textDecorationLine: 'underline', fontFamily: 'Inter' }}>Política de privacidad</Text>
                </Pressable>
              </View>
            )}
          </View>
        ) : (
          <Pressable
            style={[s.trialBtn, loadingPlan === selectedPlan && { opacity: 0.6 }]}
            onPress={() => handleCheckout(selectedPlan)}
            disabled={loadingPlan === selectedPlan}
          >
            {loadingPlan === selectedPlan
              ? <ActivityIndicator color="#fff" />
              : <Text style={s.trialBtnText}>{Platform.OS === 'web' ? 'Suscribirse' : 'Suscríbete en crescen.app'}</Text>
            }
          </Pressable>
        )
      )}

      <Text style={s.disclaimer}>
        Todos los planes incluyen acceso completo al panel de pacientes, métricas de wearable y registro nutricional.
      </Text>

      {/* ON-SCREEN DIAGNOSTIC — Build 41 (remove after fixing IAP) */}
      {Platform.OS === 'ios' && iap.diagnostic && iap.products.length === 0 && (
        <View style={{ backgroundColor: 'rgba(62,120,214,0.08)', borderWidth: 1, borderColor: 'rgba(62,120,214,0.3)', borderRadius: 12, padding: 12, marginTop: 16 }}>
          <Text style={{ fontSize: 11, fontWeight: '700', color: '#3E78D6', marginBottom: 6, fontFamily: 'JetBrains Mono' }}>DIAGNÓSTICO IAP NUTRI (build 41)</Text>
          <Text style={{ fontSize: 10, color: colors.textSecondary, fontFamily: 'JetBrains Mono', lineHeight: 16 }}>
            {`init: ${iap.diagnostic.initResult}\nSKUs (${iap.diagnostic.requestedSKUs.length}): ${iap.diagnostic.requestedSKUs.join(', ')}\nProductos: ${iap.diagnostic.productsFound}\n${iap.diagnostic.productDetails || '(vacío)'}\nFallback: ${iap.diagnostic.fallbackResult || 'n/a'}\nAll: ${iap.diagnostic.allIdsResult || 'n/a'}\nError: ${iap.diagnostic.error || 'ninguno'}`}
          </Text>
        </View>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgScreen },
  content: { padding: 20, paddingBottom: 40 },
  backBtn: { marginBottom: 16 },
  backText: { fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textMuted },
  title: { fontFamily: 'Inter', fontWeight: '800', fontSize: 24, color: colors.textPrimary, marginBottom: 6 },
  subtitle: { fontFamily: 'Inter', fontWeight: '400', fontSize: 14, color: colors.textSecondary, marginBottom: 24 },
  trialBtn: {
    backgroundColor: colors.brand,
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 24,
  },
  trialBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },
  planCard: {
    backgroundColor: colors.bgCard,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    marginBottom: 14,
  },
  planCardActive: { borderColor: colors.ok },
  planCardPopular: { borderColor: colors.brand },
  popularBadge: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.brand,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  currentBadge: {
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    fontSize: 10,
    color: colors.ok,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  planName: { fontFamily: 'Inter', fontWeight: '700', fontSize: 18, color: colors.textPrimary, marginBottom: 4 },
  planPrice: { fontFamily: 'JetBrains Mono', fontWeight: '800', fontSize: 22, color: colors.textPrimary, marginBottom: 8 },
  planPricePeriod: { fontFamily: 'Inter', fontWeight: '400', fontSize: 13, color: colors.textMuted },
  planDetail: { fontFamily: 'Inter', fontWeight: '500', fontSize: 14, color: colors.textSecondary, marginBottom: 4 },
  planExtra: { fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textFaint },
  webOnly: { fontFamily: 'Inter', fontWeight: '400', fontSize: 11, color: colors.textFaint, marginTop: 10, fontStyle: 'italic' },
  error: { fontFamily: 'Inter', fontWeight: '500', fontSize: 13, color: colors.brand, textAlign: 'center', marginTop: 16 },
  disclaimer: { fontFamily: 'Inter', fontWeight: '400', fontSize: 12, color: colors.textFaint, textAlign: 'center', marginTop: 20, lineHeight: 18 },
});
