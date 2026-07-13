import React, { useState } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, Platform, Linking, ActivityIndicator } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { colors } from '../theme';
import { supabase, SUPABASE_URL } from '../lib/supabaseClient';
import { NutriPlan } from '../hooks/useNutriSubscription';
import { useIAP } from '../hooks/useIAP';
import { IAPPaywallButtons } from './IAPPaywallButtons';

interface NutriCheckoutScreenProps {
  onBack?: () => void;
  onTrialStarted: () => void;
  onStartTrial: () => Promise<void>;
  currentPlan?: NutriPlan | null;
  trialUsed?: boolean;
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

export function NutriCheckoutScreen({ onBack, onTrialStarted, onStartTrial, currentPlan, trialUsed }: NutriCheckoutScreenProps) {
  const [loadingPlan, setLoadingPlan] = useState<NutriPlan | null>(null);
  const [trialLoading, setTrialLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedPlan, setSelectedPlan] = useState<NutriPlan | null>(null);
  const iap = useIAP('nutritionist');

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
      setError(e.message || 'Error al iniciar trial');
    }
    setTrialLoading(false);
  };

  const handleCheckout = async (plan: NutriPlan) => {
    if (Platform.OS !== 'web') {
      Linking.openURL('https://crescen.app/app');
      return;
    }

    setLoadingPlan(plan);
    setError(null);

    try {
      const session = (await supabase.auth.getSession()).data.session;
      if (!session) { setError('Sesión expirada'); setLoadingPlan(null); return; }

      const res = await fetch(`${SUPABASE_URL}/functions/v1/nutri-checkout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ plan }),
      });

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
      setError(e.message || 'Error de conexión');
    }
    setLoadingPlan(null);
  };

  return (
    <ScrollView style={s.container} contentContainerStyle={s.content}>
      {onBack && (
        <Pressable onPress={onBack} style={s.backBtn}>
          <Text style={s.backText}>← Volver</Text>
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

        return (
          <Pressable
            key={p.plan}
            style={[s.planCard, isCurrentPlan && s.planCardActive, p.popular && s.planCardPopular, selectedPlan === p.plan && { borderColor: colors.brand, borderWidth: 2 }]}
            onPress={() => {
              if (!isCurrentPlan) setSelectedPlan(p.plan);
            }}
            disabled={isCurrentPlan || isLoading}
          >
            {p.popular && <Text style={s.popularBadge}>Más popular</Text>}
            {isCurrentPlan && <Text style={s.currentBadge}>Plan actual</Text>}

            <Text style={s.planName}>{p.name}</Text>
            <Text style={[s.planPrice, isCurrentPlan && { color: colors.ok }]}>
              {fmtPrice(p.price)}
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
        Platform.OS === 'ios' && iap.available ? (
          <IAPPaywallButtons
            iapAvailable={iap.available}
            iapLoading={iap.purchasing}
            mpLoading={loadingPlan === selectedPlan}
            iapPrice={iap.products.find(p => p.productId === planToIAPId[selectedPlan])?.localizedPrice}
            mpPrice={fmtPrice(PLANS.find(p => p.plan === selectedPlan)?.price || 0)}
            onIAPPurchase={() => iap.purchase(planToIAPId[selectedPlan])}
            onMercadoPago={() => handleCheckout(selectedPlan)}
          />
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
