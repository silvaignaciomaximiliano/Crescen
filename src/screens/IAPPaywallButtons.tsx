import React from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Linking, ActivityIndicator } from 'react-native';
import { colors } from '../theme';

interface IAPPaywallButtonsProps {
  /** IAP purchase handler — called when user taps IAP button */
  onIAPPurchase: () => void;
  /** MercadoPago handler — called when user taps MP button */
  onMercadoPago: () => void;
  /** Whether IAP is available (only on iOS) */
  iapAvailable: boolean;
  /** Loading state for IAP */
  iapLoading: boolean;
  /** Loading state for MercadoPago */
  mpLoading: boolean;
  /** Price string from StoreKit (e.g. "$5.990") */
  iapPrice?: string;
  /** Price string for MercadoPago (e.g. "$4.990") */
  mpPrice?: string;
}

/**
 * Dual payment buttons — shown only on iOS.
 * On Android/web, only MercadoPago is shown (handled by the parent).
 * 
 * This component renders BOTH options at the same level per Apple guidelines.
 */
export function IAPPaywallButtons({
  onIAPPurchase,
  onMercadoPago,
  iapAvailable,
  iapLoading,
  mpLoading,
  iapPrice,
  mpPrice,
}: IAPPaywallButtonsProps) {
  // On non-iOS, this component shouldn't be rendered — but just in case
  if (Platform.OS !== 'ios') return null;

  return (
    <View style={s.container}>
      {/* IAP button — primary on iOS */}
      {iapAvailable && (
        <Pressable
          style={[s.iapBtn, iapLoading && { opacity: 0.6 }]}
          onPress={onIAPPurchase}
          disabled={iapLoading}
        >
          {iapLoading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <>
              <Text style={s.iapBtnText}>Suscribirse</Text>
              {iapPrice && <Text style={s.iapPrice}>{iapPrice}/mes</Text>}
            </>
          )}
        </Pressable>
      )}

      {/* MercadoPago link-out button */}
      <Pressable
        style={[s.mpBtn, mpLoading && { opacity: 0.6 }]}
        onPress={onMercadoPago}
        disabled={mpLoading}
      >
        {mpLoading ? (
          <ActivityIndicator color={colors.textPrimary} />
        ) : (
          <>
            <Text style={s.mpBtnText}>Pagar en el navegador</Text>
            {mpPrice && <Text style={s.mpPrice}>{mpPrice}/mes</Text>}
          </>
        )}
      </Pressable>

      {/* Legal text */}
      <Text style={s.legal}>
        La suscripción se renueva automáticamente cada mes. Puedes cancelar en cualquier momento desde los ajustes de tu cuenta.
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  container: { gap: 12, marginTop: 16 },
  iapBtn: {
    backgroundColor: colors.brand,
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
  },
  iapBtnText: { fontFamily: 'Inter', fontWeight: '700', fontSize: 16, color: '#fff' },
  iapPrice: { fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 12, color: 'rgba(255,255,255,0.7)', marginTop: 4 },
  mpBtn: {
    backgroundColor: colors.bgCard,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 15,
    paddingVertical: 16,
    alignItems: 'center',
  },
  mpBtnText: { fontFamily: 'Inter', fontWeight: '600', fontSize: 15, color: colors.textPrimary },
  mpPrice: { fontFamily: 'JetBrains Mono', fontWeight: '500', fontSize: 12, color: colors.textMuted, marginTop: 4 },
  legal: {
    fontFamily: 'Inter',
    fontWeight: '400',
    fontSize: 11,
    color: colors.textFaint,
    textAlign: 'center',
    lineHeight: 15,
    marginTop: 8,
  },
});
