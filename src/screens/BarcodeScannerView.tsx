/**
 * BarcodeScannerView — camera in a controlled square frame.
 *
 * Layout: normal app screen with a square CameraView centered.
 * No fullscreen, no overlay, no aspect ratio calculations.
 * The square frame IS the scan area — simple and predictable on any device.
 */
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, Platform, Dimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, radius, space } from '../theme';

// Lazy-import expo-camera: safety net for builds without the native module
let CameraView: any = null;
let useCameraPermissions: any = null;
try {
  const mod = require('expo-camera');
  CameraView = mod.CameraView;
  useCameraPermissions = mod.useCameraPermissions;
} catch {}

let Haptics: any = null;
try {
  Haptics = require('expo-haptics');
} catch {}

interface Props {
  onScan: (gtin: string) => void;
  onCancel: () => void;
  onPermissionDenied: () => void;
  onManualEntry?: () => void;
}

/** Check if the barcode scanner native module is available */
export function isScannerAvailable(): boolean {
  return CameraView !== null && useCameraPermissions !== null;
}

// Square frame: screen width minus standard margins
const SCREEN_WIDTH = Dimensions.get('window').width;
const FRAME_SIZE = SCREEN_WIDTH - (space.md * 2);

export function BarcodeScannerView({ onScan, onCancel, onPermissionDenied, onManualEntry }: Props) {
  // Permission state
  const [permission, requestPermission] = useCameraPermissions?.() ?? [null, async () => null];
  const [permissionRequested, setPermissionRequested] = useState(false);

  // Debounce: ignore same GTIN for 2 seconds
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });

  // Visual feedback
  const [scannedCode, setScannedCode] = useState<string | null>(null);

  // Request permission on mount
  useEffect(() => {
    if (!permission) return;
    if (!permission.granted && !permissionRequested) {
      setPermissionRequested(true);
      requestPermission().then((result: any) => {
        if (result && !result.granted) {
          onPermissionDenied();
        }
      });
    }
  }, [permission, permissionRequested]);

  // If permission explicitly denied
  useEffect(() => {
    if (permission && !permission.granted && permissionRequested && !permission.canAskAgain) {
      onPermissionDenied();
    }
  }, [permission, permissionRequested]);

  const handleBarcodeScanned = useCallback(({ type, data }: { type: string; data: string }) => {
    const now = Date.now();
    const last = lastScanRef.current;

    // Debounce: ignore same code within 2 seconds
    if (data === last.code && now - last.time < 2000) return;
    lastScanRef.current = { code: data, time: now };

    // Haptic feedback
    if (Platform.OS !== 'web' && Haptics) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    }

    // Visual feedback
    setScannedCode(data);

    // Deliver result after brief visual confirmation
    setTimeout(() => onScan(data), 500);
  }, [onScan]);

  // If camera module not available
  if (!CameraView) {
    onPermissionDenied();
    return null;
  }

  // While waiting for permission
  if (!permission || !permission.granted) {
    return (
      <View style={st.screen}>
        <View style={st.header}>
          <Pressable onPress={onCancel} hitSlop={12}>
            <Text style={st.closeText}>✕</Text>
          </Pressable>
          <Text style={st.title}>Escanear producto</Text>
          <View style={{ width: 24 }} />
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={st.instruction}>Solicitando permiso de cámara...</Text>
        </View>
      </View>
    );
  }

  return (
    <View style={st.screen}>
      {/* Header */}
      <View style={st.header}>
        <Pressable onPress={onCancel} hitSlop={12}>
          <Text style={st.closeText}>✕</Text>
        </Pressable>
        <Text style={st.title}>Escanear producto</Text>
        <View style={{ width: 24 }} />
      </View>

      {/* Square camera frame, centered */}
      <View style={st.frameContainer}>
        <View style={st.frame}>
          <CameraView
            style={{ flex: 1, borderRadius: radius.card }}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['ean-13', 'ean-8', 'upc-a'] }}
            onBarcodeScanned={handleBarcodeScanned}
          />
          {/* Scanned code feedback */}
          {scannedCode && (
            <View style={st.feedbackBadge}>
              <Text style={st.feedbackText}>{scannedCode}</Text>
            </View>
          )}
        </View>
      </View>

      {/* Manual entry link — wrapped in SafeAreaView (bottom edge) so it clears the
          Android nav bar (all three modes) and the iOS home indicator using the REAL
          inset, not a hardcoded pad. */}
      {onManualEntry && (
        <SafeAreaView edges={['bottom']}>
          <Pressable onPress={onManualEntry} style={{ alignItems: 'center', paddingVertical: 16 }}>
            <Text style={{ fontFamily: 'Inter', fontWeight: '500', fontSize: 15, color: colors.textMuted }}>¿No lo lee? Ingresar código</Text>
          </Pressable>
        </SafeAreaView>
      )}
    </View>
  );
}

const st = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bgScreen,
    paddingHorizontal: space.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 60,
    paddingBottom: 16,
  },
  closeText: {
    fontSize: 20,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.textPrimary,
    fontFamily: 'Inter',
  },
  frameContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  frame: {
    width: FRAME_SIZE,
    height: FRAME_SIZE,
    borderRadius: radius.card,
    backgroundColor: '#000',
  },
  feedbackBadge: {
    position: 'absolute',
    bottom: 16,
    alignSelf: 'center',
    backgroundColor: 'rgba(47,191,113,0.9)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
  },
  feedbackText: {
    fontSize: 13,
    fontFamily: 'JetBrains Mono',
    fontWeight: '700',
    color: '#fff',
    letterSpacing: 1,
  },
  instruction: {
    fontSize: 14,
    fontFamily: 'Inter',
    fontWeight: '500',
    color: colors.textMuted,
    textAlign: 'center',
  },
});
