import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  StatusBar, Platform, ActivityIndicator,
  TextInput, KeyboardAvoidingView, ScrollView, BackHandler, Linking, Pressable, Keyboard, Alert, AppState,
  useWindowDimensions, ToastAndroid,
} from 'react-native';
import { useFonts, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold } from '@expo-google-fonts/inter';
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import { Colors, Fonts } from './constants/colors';
import { SUPABASE_URL, supabase } from './src/lib/supabaseClient';
import { authFetch } from './src/lib/authFetch';
import { writeBrandCache } from './src/lib/brandCache';
import { AuthProvider, useAuth } from './src/hooks/useAuth';
import { useAppStorage, AppStorageProvider } from './src/hooks/useAppStorage';
import { HoyScreen } from './src/screens/HoyScreen';
import { RegistrarSheet } from './src/screens/RegistrarSheet';
import { ProgresoScreen } from './src/screens/ProgresoScreen';
import { CoachScreen } from './src/screens/CoachScreen';
import { ConfigScreen } from './src/screens/ConfigScreen';
import { BottomNav } from './src/ui/BottomNav';
import { Touchable } from './src/ui/Touchable';
import { colors } from './src/theme';
import { PrimaryButton } from './src/ui/PrimaryButton';
import Svg, { Path } from 'react-native-svg';
import ScreenOnboarding from './src/components/ScreenOnboarding';
import { CrescenLogo } from './src/ui/CrescenLogo';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { identifyUser, trackScreen, trackEvent, trackAppOpened, markColdStartTracked, resetAnalytics } from './src/lib/analytics';
import { SourcePickerScreen } from './src/screens/SourcePickerScreen';
import { NutriScreen } from './src/screens/NutriScreen';
import { HealthPrePermissionScreen } from './src/screens/HealthPrePermissionScreen';
import { HealthConnectedScreen } from './src/screens/HealthConnectedScreen';
import { HealthPartialScreen } from './src/screens/HealthPartialScreen';
import { HealthDeniedScreen } from './src/screens/HealthDeniedScreen';
import { DataSourceSettingsScreen } from './src/screens/DataSourceSettingsScreen';
import { LockScreen } from './src/screens/LockScreen';
import { PrivacyScreen } from './src/screens/PrivacyScreen';
import { TermsScreen } from './src/screens/TermsScreen';
import { useHealthKitShared, HealthKitProvider, HealthSource } from './src/hooks/useHealthKit';
import { useWhoopAuth, WhoopAuthProvider } from './src/hooks/useWhoopAuth';
import { useWearableMetrics, WearableMetricsProvider } from './src/hooks/useWearableMetrics';
import { useSubscription, SubscriptionProvider } from './src/hooks/useSubscription';
import { DayClosureProvider } from './src/providers/DayClosureProvider';
import { FoodLogProvider } from './src/providers/FoodLogProvider';
import { useIAP } from './src/hooks/useIAP';
import { utcToLocalDateKey } from './src/utils/dateKeys';
import { initSentry, setSentryUser, clearSentryUser, captureError } from './src/lib/sentry';
import { loadTelemetryConfig, startTelemetryRefresh, setTelemetryUserId } from './src/lib/telemetryConfig';
import { checkMinVersion } from './src/lib/minVersion';
import { ForceUpdateScreen } from './src/screens/ForceUpdateScreen';
import { UpdateRecommendedBanner } from './src/components/UpdateRecommendedBanner';
import { ErrorBoundary } from './src/ui/ErrorBoundary';
import { SOCIAL_LOGIN_ENABLED } from './src/config/featureFlags';
import { GoogleLogo } from './src/components/icons/GoogleLogo';
import { AppleLogo } from './src/components/icons/AppleLogo';
import * as SplashScreen from 'expo-splash-screen';

// Initialize Sentry as early as possible
initSentry();

// Keep splash screen visible until fonts + auth are resolved
SplashScreen.preventAutoHideAsync();

// Load telemetry config (non-blocking — uses defaults if table doesn't exist)
loadTelemetryConfig();
startTelemetryRefresh();

// ===== GLOBAL FONT FIX (iOS WebKit) =====
// iOS Chrome/Safari no matchea @font-face sin font-weight explícito.
// Esperamos a que expo-font cargue, luego parcheamos las reglas @font-face
// agregando font-weight: 1 999 para que matcheen siempre.
function patchFontFaceRules() {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  setTimeout(() => {
    const styleEl = document.getElementById('expo-generated-fonts');
    if (!styleEl || !(styleEl instanceof HTMLStyleElement)) return;
    const sheet = styleEl.sheet;
    if (!sheet) return;
    const rules = [...sheet.cssRules];
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i];
      if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue('font-family');
        if (family.includes('JetBrainsMono') || family.includes('Inter')) {
          const src = rule.style.getPropertyValue('src');
          const display = rule.style.getPropertyValue('font-display') || 'auto';
          sheet.deleteRule(i);
          sheet.insertRule(
            `@font-face { font-family: ${family}; src: ${src}; font-display: ${display}; font-weight: 1 999; }`,
            i
          );
        }
      }
    }
  }, 100);
}

// ===== OAUTH CALLBACK HANDLER =====
// Si esta ventana es un popup que volvió de Whoop con ?code=, 
// procesamos el token exchange y cerramos sin renderizar la app.
function isOAuthCallback(): boolean {
  if (Platform.OS !== 'web') return false;
  const params = new URLSearchParams(window.location.search);
  return !!params.get('code') && !!params.get('state');
}

function OAuthCallbackScreen() {
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    async function handleCallback() {
      const params = new URLSearchParams(window.location.search);
      const code = params.get('code')!;
      const state = params.get('state')!;
      const savedState = localStorage.getItem('whoop_oauth_state');

      if (state !== savedState) {
        setStatus('error');
        setErrorMsg('Estado OAuth inválido.');
        return;
      }

      localStorage.removeItem('whoop_oauth_state');
      window.history.replaceState(null, '', window.location.pathname);

      try {
        const redirectUri = window.location.origin + window.location.pathname.replace(/\/?$/, '/');

        const res = await fetch(`${SUPABASE_URL}/functions/v1/whoop-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
          }),
        });

        if (!res.ok) {
          const errBody = await res.text();
          throw new Error(`Error ${res.status}: ${errBody}`);
        }
        const data = await res.json();
        if (!data.access_token) throw new Error('No access_token');

        localStorage.setItem('whoop_tokens', JSON.stringify({
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          expiresAt: Date.now() + data.expires_in * 1000,
        }));

        // Notificar ventana principal y cerrar inmediatamente
        if (window.opener) {
          window.opener.postMessage({ type: 'whoop_connected' }, window.location.origin);
          window.close();
          return;
        }
        setStatus('success');
      } catch (e: any) {
        setStatus('error');
        setErrorMsg(e.message || 'Error al conectar');
      }
    }
    handleCallback();
  }, []);

  return (
    <View style={{ flex: 1, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' }}>
      {status === 'loading' && (
        <>
          <ActivityIndicator color={Colors.brand} size="large" />
          <Text style={{ color: Colors.t2, marginTop: 12 }}>Conectando con Whoop...</Text>
        </>
      )}
      {status === 'success' && (
        <>
          <Text style={{ fontSize: 32, marginBottom: 8 }}>✓</Text>
          <Text style={{ color: Colors.eat, fontSize: 16, fontWeight: '600' }}>Whoop conectado</Text>
          <Text style={{ color: Colors.t2, fontSize: 12, marginTop: 8 }}>Puedes cerrar esta ventana.</Text>
        </>
      )}
      {status === 'error' && (
        <>
          <Text style={{ fontSize: 32, marginBottom: 8 }}>✕</Text>
          <Text style={{ color: Colors.error, fontSize: 14 }}>{errorMsg}</Text>
        </>
      )}
    </View>
  );
}

// ===== DETECT EMAIL CONFIRMATION BEFORE RENDER =====
// Must capture the hash BEFORE Supabase SDK processes it
const _initialHash = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.hash : '';
const _wasEmailConfirm = _initialHash.includes('type=signup') || _initialHash.includes('type=email');
const _wasLinkExpired = _initialHash.includes('error=access_denied');
if (Platform.OS === 'web' && typeof window !== 'undefined' && (_wasEmailConfirm || _wasLinkExpired)) {
  window.history.replaceState(null, '', window.location.pathname);
}

type Tab = 'hoy' | 'progreso' | 'coach' | 'nutri';

// Ventana para el doble-toque-para-salir (Android). NO MEDIDO / criterio de diseño:
// 2s es el estándar de facto en apps Android; suficiente para leer el toast sin que
// un segundo back accidental salga, y corto para no atrapar al que sí quiere salir.
const DOUBLE_BACK_EXIT_MS = 2000;

// ===== PANTALLA NUEVA CONTRASEÑA (Recovery) =====
function ScreenResetPassword() {
  const { user, updatePassword, clearRecoveryMode, signOut } = useAuth();
  const [password, setPassword]   = useState('');
  const [confirm,  setConfirm]    = useState('');
  const [loading,  setLoading]    = useState(false);
  const [error,    setError]      = useState<string | null>(null);
  const [success,  setSuccess]    = useState(false);
  const [showPass, setShowPass]   = useState(false);
  const [showForm, setShowForm]   = useState(false);

  // Determine if user is OAuth-only (no email/password identity)
  // Uses app_metadata.providers (always in JWT) — unified with ConfigScreen
  const providers = user?.app_metadata?.providers as string[] | undefined;
  const hasEmailIdentity = !providers || providers.length === 0 || providers.includes('email');
  const oauthProvider = !hasEmailIdentity
    ? (providers!.includes('google') ? 'google' : providers!.includes('apple') ? 'apple' : null)
    : null;
  const providerLabel = oauthProvider === 'google' ? 'Google' : oauthProvider === 'apple' ? 'Apple' : null;

  const handleReset = async () => {
    setError(null);
    if (!password.trim() || !confirm.trim()) { setError('Completa ambos campos'); return; }
    if (password.length < 6) { setError('Mínimo 6 caracteres'); return; }
    if (password !== confirm) { setError('Las contraseñas no coinciden'); return; }

    setLoading(true);
    const err = await updatePassword(password);
    setLoading(false);
    if (err) { setError(err); }
    else { setSuccess(true); }
  };

  return (
    <View style={s.outer}>
      <View style={s.phone}>
        <SafeAreaView style={s.safe} edges={['top']}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={auth.container} keyboardShouldPersistTaps="handled">

              <View style={{ marginBottom: 36 }}><CrescenLogo size={28} /></View>

              {success ? (
                <View style={auth.successBox}>
                  <Text style={auth.successIcon}>✓</Text>
                  <Text style={auth.successTitle}>Contraseña actualizada</Text>
                  <Text style={auth.successSub}>Tu contraseña se cambió exitosamente.</Text>
                  <TouchableOpacity onPress={() => clearRecoveryMode()}>
                    <Text style={auth.switchText}>Continuar →</Text>
                  </TouchableOpacity>
                </View>
              ) : !hasEmailIdentity && !showForm ? (
                /* OAuth-only account: show info before revealing the form */
                <View style={{ alignItems: 'center', gap: 16, paddingTop: 20 }}>
                  <Text style={{ fontSize: 22, fontWeight: '700', color: Colors.t1, textAlign: 'center' }}>
                    Cuenta vinculada
                  </Text>
                  <Text style={{ fontSize: 14, color: Colors.t2, textAlign: 'center', lineHeight: 22 }}>
                    {providerLabel
                      ? `Actualmente inicias sesión con ${providerLabel}. Puedes agregar una contraseña a tu cuenta si lo deseas.`
                      : 'Actualmente inicias sesión con un proveedor externo. Puedes agregar una contraseña a tu cuenta si lo deseas.'}
                  </Text>
                  <TouchableOpacity
                    style={[auth.btn, { marginTop: 8 }]}
                    onPress={() => setShowForm(true)}
                  >
                    <Text style={auth.btnText}>Agregar contraseña</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { clearRecoveryMode(); signOut(); }}>
                    <Text style={{ fontSize: 13, color: Colors.t2, textAlign: 'center' }}>Volver al inicio</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  <Text style={{ fontSize: 22, fontWeight: '700', color: Colors.t1, marginBottom: 8, textAlign: 'center' }}>
                    Nueva contraseña
                  </Text>
                  <Text style={{ fontSize: 13, color: Colors.t2, marginBottom: 28, textAlign: 'center' }}>
                    Ingresa tu nueva contraseña para recuperar tu cuenta.
                  </Text>

                  <View style={auth.fieldWrap}>
                    <Text style={auth.fieldLabel}>NUEVA CONTRASEÑA</Text>
                    <View style={{ position: 'relative' }}>
                      <TextInput
                        style={auth.input}
                        value={password}
                        onChangeText={setPassword}
                        placeholder="Mínimo 6 caracteres"
                        placeholderTextColor={Colors.t3}
                        secureTextEntry={!showPass}
                        keyboardAppearance="dark"
                      />
                      <Pressable onPress={() => setShowPass(v => !v)} style={{ position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' }} hitSlop={8}>
                        <Text style={{ fontSize: 16, color: Colors.t2 }}>{showPass ? '◉' : '◎'}</Text>
                      </Pressable>
                    </View>
                  </View>

                  <View style={auth.fieldWrap}>
                    <Text style={auth.fieldLabel}>CONFIRMAR CONTRASEÑA</Text>
                    <View style={{ position: 'relative' }}>
                      <TextInput
                        style={auth.input}
                        value={confirm}
                        onChangeText={setConfirm}
                        placeholder="Repite la contraseña"
                        placeholderTextColor={Colors.t3}
                        secureTextEntry={!showPass}
                        keyboardAppearance="dark"
                      />
                      <Pressable onPress={() => setShowPass(v => !v)} style={{ position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' }} hitSlop={8}>
                        <Text style={{ fontSize: 16, color: Colors.t2 }}>{showPass ? '◉' : '◎'}</Text>
                      </Pressable>
                    </View>
                  </View>

                  {error && <Text style={auth.error}>{error}</Text>}

                  <TouchableOpacity
                    style={[auth.btn, loading && { opacity: 0.6 }]}
                    onPress={handleReset}
                    disabled={loading}
                  >
                    {loading
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={auth.btnText}>Guardar contraseña</Text>
                    }
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => { clearRecoveryMode(); signOut(); }}
                    style={{ marginTop: 16 }}
                  >
                    <Text style={{ fontSize: 13, color: Colors.t2, textAlign: 'center' }}>Cancelar</Text>
                  </TouchableOpacity>
                </>
              )}
            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </View>
  );
}

// ===== PANTALLA LOGIN / REGISTRO =====
function ScreenAuth() {
  const { signIn, signUp, signInWithGoogle, signInWithApple, resetPassword, sessionExpired } = useAuth();
  const { height: windowHeight } = useWindowDimensions();
  const [layoutHeight, setLayoutHeight] = useState<number | null>(null);

  // Use onLayout height (real available after insets) when available, fallback to window for first render
  const vpHeight = layoutHeight ?? windowHeight;

  // Adaptive spacing: lerp between min (viewport 550) and max (viewport 750)
  const t = Math.min(1, Math.max(0, (vpHeight - 550) / 200));
  const sp = {
    paddingTop: 24 + t * (64 - 24),       // 24..64
    paddingBottom: 16 + t * (40 - 16),     // 16..40
    logoMB: 16 + t * (36 - 16),            // 16..36
    toggleMB: 16 + t * (28 - 16),          // 16..28
    socialMT: 16 + t * (28 - 16),          // 16..28
  };

  const [mode,     setMode]     = useState<'login' | 'register'>('login');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [success,  setSuccess]  = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [otpCode,  setOtpCode]  = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpFocused, setOtpFocused] = useState(false);
  const otpAutoPastedRef = React.useRef(false);  // true after first successful auto-paste attempt
  const otpRejectedClipRef = React.useRef('');   // last clipboard value that failed validation — don't retry
  const otpWasAutoPasted = React.useRef(false);  // was the current otpCode value auto-pasted?

  // Auto-paste from clipboard when screen appears or app returns to foreground
  React.useEffect(() => {
    if (!success) { otpAutoPastedRef.current = false; otpRejectedClipRef.current = ''; return; }

    const tryAutoPaste = async () => {
      if (otpAutoPastedRef.current) return;  // already auto-pasted this session
      if (otpCode.length > 0) return;        // user already typed something
      try {
        const { getStringAsync } = await import('expo-clipboard');
        const text = await getStringAsync();
        const clean = text.replace(/[^0-9]/g, '').slice(0, 6);
        if (clean.length !== 6) return;
        if (clean === otpRejectedClipRef.current) return; // this exact value already failed
        otpAutoPastedRef.current = true;
        otpWasAutoPasted.current = true;
        setOtpCode(clean);
        setOtpError(null);
        setOtpLoading(true);
        supabase.auth.verifyOtp({ email: email.trim(), token: clean, type: 'signup' }).then(({ error: otpErr }) => {
          setOtpLoading(false);
          if (otpErr) {
            otpRejectedClipRef.current = clean; // block this value from being retried
            otpAutoPastedRef.current = false;   // allow a fresh auto-paste after resend
            otpWasAutoPasted.current = false;
            setOtpError('Código no válido. Puede ser un código anterior. Ingresa el último que recibiste.');
            setOtpCode('');
          } else {
            trackEvent('email_verification_completed', 'auth');
          }
        });
      } catch {}
    };

    tryAutoPaste();

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') tryAutoPaste();
    });
    return () => sub.remove();
  }, [success, email]);

  const handleSubmit = async () => {
    setError(null);
    if (!email.trim() || !password.trim()) { setError('Completa todos los campos'); return; }
    if (password.length < 6) { setError('La contraseña debe tener al menos 6 caracteres'); return; }

    setLoading(true);
    if (mode === 'login') {
      const err = await signIn(email.trim(), password);
      if (err) {
        if (err === 'Invalid login credentials') {
          setError("Email o contraseña incorrecta. ¿No tienes cuenta? Toca 'Crear Cuenta'");
        } else if (err.includes('Email not confirmed') || err.includes('email_not_confirmed')) {
          setError(null);
          setSuccess(true);
        } else {
          setError(err);
        }
      }
    } else {
      trackEvent('signup_started', 'auth');
      const err = await signUp(email.trim(), password);
      if (err) setError(err);
      else {
        trackEvent('signup_completed', 'auth');
        trackEvent('email_verification_sent', 'auth');
        setSuccess(true);
      }
    }
    setLoading(false);
  };

  return (
    <View style={s.outer}>
      <View style={s.phone}>
        <SafeAreaView style={s.safe} edges={['top']}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
            <ScrollView
              contentContainerStyle={[auth.container, { paddingTop: sp.paddingTop, paddingBottom: sp.paddingBottom }]}
              keyboardShouldPersistTaps="handled"
              onLayout={(e) => {
                const h = e.nativeEvent.layout.height;
                setLayoutHeight(h);
              }}
            >

              {/* Session expired banner */}
              {sessionExpired && (
                <View style={{ backgroundColor: 'rgba(245,165,36,0.08)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.25)', borderRadius: 12, padding: 12, marginBottom: 16, width: '100%' }}>
                  <Text style={{ fontSize: 13, color: '#F5A524', textAlign: 'center', fontFamily: 'Inter' }}>Tu sesión expiró. Inicia sesión de nuevo.</Text>
                </View>
              )}

              {/* Logo */}
              <View style={{ marginBottom: sp.logoMB }}><CrescenLogo size={28} /></View>

              {success ? (
                <View style={auth.successBox}>
                  <Text style={auth.successIcon}>✉️</Text>
                  <Text style={auth.successTitle}>Ingresa el código</Text>
                  <Text style={auth.successSub}>
                    Enviamos un código de 6 dígitos a {email}
                  </Text>
                  <TextInput
                    style={[auth.input, { textAlign: 'center', fontSize: Platform.OS === 'android' ? 20 : 24, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: Platform.OS === 'android' ? 12 : 8, marginTop: 20, borderWidth: 2, borderColor: otpFocused ? Colors.brand : 'rgba(255,255,255,0.1)', backgroundColor: otpFocused ? 'rgba(226,35,26,0.04)' : '#14181F', paddingVertical: Platform.OS === 'android' ? 14 : 12, minHeight: Platform.OS === 'android' ? 56 : 50 }]}
                    value={otpCode}
                    onFocus={() => setOtpFocused(true)}
                    onBlur={() => setOtpFocused(false)}
                    selectionColor={Colors.brand}
                    cursorColor={Colors.brand}
                    onChangeText={(v) => {
                      const clean = v.replace(/[^0-9]/g, '').slice(0, 6);
                      otpWasAutoPasted.current = false; // user is typing manually
                      setOtpCode(clean);
                      setOtpError(null);
                      // Auto-submit when 6 digits
                      if (clean.length === 6) {
                        setOtpLoading(true);
                        supabase.auth.verifyOtp({ email: email.trim(), token: clean, type: 'signup' }).then(({ error: otpErr }) => {
                          setOtpLoading(false);
                          if (otpErr) {
                            setOtpError('Código incorrecto. Intenta de nuevo.');
                            setOtpCode('');
                          } else {
                            trackEvent('email_verification_completed', 'auth');
                          }
                          // Success: onAuthStateChange will fire and user will be logged in
                        });
                      }
                    }}
                    placeholder="— — — — — —"
                    placeholderTextColor={Colors.t3}
                    keyboardType={Platform.OS === 'ios' ? 'number-pad' : 'numeric'}
                    textContentType={Platform.OS === 'ios' ? 'oneTimeCode' : undefined}
                    autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
                    maxLength={6}
                    autoFocus
                  />
                  {otpLoading && <ActivityIndicator color={Colors.brand} style={{ marginTop: 12 }} />}
                  {otpError && <Text style={[auth.error, { marginTop: 12 }]}>{otpError}</Text>}
                  <TouchableOpacity onPress={async () => {
                    setOtpLoading(true);
                    await supabase.auth.resend({ type: 'signup', email: email.trim() });
                    setOtpLoading(false);
                    setResetSent(true);
                    // Reset auto-paste so it fires again with the new code
                    otpAutoPastedRef.current = false;
                    otpRejectedClipRef.current = '';
                    otpWasAutoPasted.current = false;
                    setOtpCode('');
                    setOtpError(null);
                  }} style={{ marginTop: 20 }}>
                    <Text style={{ fontSize: 13, color: Colors.brand, textAlign: 'center' }}>
                      {resetSent ? '✓ Código reenviado' : '¿No llegó? Reenviar código'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setSuccess(false); setMode('login'); setResetSent(false); setOtpCode(''); setOtpError(null); }} style={{ marginTop: 12 }}>
                    <Text style={{ fontSize: 13, color: Colors.t2, textAlign: 'center' }}>‹</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  {/* Social login — moved ABOVE the tabs on purpose. Social auth is
                      unified (creates OR signs in depending on whether the account
                      exists — that's how OAuth works). Placing it above the
                      login/register tabs makes clear the tabs govern ONLY the email
                      path below; social is a separate one-tap route that doesn't
                      respect the tab. Fixes: "was on Iniciar sesión, Google created
                      an account". */}
                  {SOCIAL_LOGIN_ENABLED && (
                    <View style={{ gap: 12, width: '100%', marginBottom: sp.toggleMB }}>
                      <View style={{ flexDirection: 'row', gap: 12 }}>
                        <TouchableOpacity
                          style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: '#14181F', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                          onPress={async () => { setLoading(true); const err = await signInWithGoogle(); if (err) { setError(err); } setLoading(false); }}
                        >
                          <GoogleLogo size={18} />
                          <Text style={{ fontSize: 14, fontWeight: '600', color: Colors.t1, fontFamily: 'Inter' }}>Google</Text>
                        </TouchableOpacity>
                        {Platform.OS !== 'android' && (
                          <TouchableOpacity
                            style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: '#14181F', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                            onPress={async () => { setLoading(true); const err = await signInWithApple(); if (err) { setError(err); } setLoading(false); }}
                          >
                            <AppleLogo size={18} color="#EEF1F5" />
                            <Text style={{ fontSize: 14, fontWeight: '600', color: Colors.t1, fontFamily: 'Inter' }}>Apple</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                      {/* Divider now separates social (above) from email (below) —
                          "o con tu email" reframes email as the alternative to social. */}
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 4 }}>
                        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.08)' }} />
                        <Text style={{ fontSize: 11, color: Colors.t3, fontFamily: 'Inter' }}>o con tu email</Text>
                        <View style={{ flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.08)' }} />
                      </View>
                    </View>
                  )}

                  {/* Toggle — governs ONLY the email/password path below */}
                  <View style={[auth.toggle, { marginBottom: sp.toggleMB }]}>
                    <TouchableOpacity
                      style={[auth.toggleOpt, mode === 'login' && auth.toggleActive]}
                      onPress={() => { setMode('login'); setError(null); }}
                    >
                      <Text style={[auth.toggleText, mode === 'login' && auth.toggleTextActive]} maxFontSizeMultiplier={1.2} numberOfLines={1}>Iniciar sesión</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[auth.toggleOpt, mode === 'register' && auth.toggleActive]}
                      onPress={() => { setMode('register'); setError(null); }}
                    >
                      <Text style={[auth.toggleText, mode === 'register' && auth.toggleTextActive]} maxFontSizeMultiplier={1.2} numberOfLines={1}>Crear cuenta</Text>
                    </TouchableOpacity>
                  </View>

                  {/* Campos */}
                  <View style={auth.fieldWrap}>
                    <Text style={auth.fieldLabel}>EMAIL</Text>
                    <TextInput
                      style={auth.input}
                      value={email}
                      onChangeText={setEmail}
                      placeholder="tu@email.com"
                      placeholderTextColor={Colors.t3}
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardAppearance="dark"
                    />
                  </View>

                  <View style={auth.fieldWrap}>
                    <Text style={auth.fieldLabel}>CONTRASEÑA</Text>
                    <View style={{ position: 'relative' }}>
                      <TextInput
                        style={auth.input}
                        value={password}
                        onChangeText={setPassword}
                        placeholder="Mínimo 6 caracteres"
                        placeholderTextColor={Colors.t3}
                        secureTextEntry={!showPass}
                        keyboardAppearance="dark"
                      />
                      <Pressable onPress={() => setShowPass(v => !v)} style={{ position: 'absolute', right: 14, top: 0, bottom: 0, justifyContent: 'center' }} hitSlop={8}>
                        <Text style={{ fontSize: 16, color: Colors.t2 }}>{showPass ? '◉' : '◎'}</Text>
                      </Pressable>
                    </View>
                  </View>

                  {error && <Text style={auth.error}>{error}</Text>}

                  <TouchableOpacity
                    style={[auth.btn, loading && { opacity: 0.6 }]}
                    onPress={handleSubmit}
                    disabled={loading}
                  >
                    {loading
                      ? <ActivityIndicator color="#fff" />
                      : <Text style={auth.btnText}>{mode === 'login' ? 'Entrar' : 'Crear cuenta'}</Text>
                    }
                  </TouchableOpacity>

                  {mode === 'register' && (
                    <Text style={{ fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 16, fontFamily: 'Inter', marginTop: 14 }}>
                      Al crear tu cuenta aceptas nuestros{' '}
                      <Text
                        style={{ color: colors.textMuted, textDecorationLine: 'underline' }}
                        onPress={() => Linking.openURL('https://crescen.app/terminos.html')}
                      >Términos de uso</Text>
                      {' '}y nuestra{' '}
                      <Text
                        style={{ color: colors.textMuted, textDecorationLine: 'underline' }}
                        onPress={() => Linking.openURL('https://crescen.app/privacidad.html')}
                      >Política de Privacidad</Text>.
                    </Text>
                  )}

                  {mode === 'login' && (
                    <TouchableOpacity
                      onPress={async () => {
                        if (!email.trim()) { setError('Ingresa tu email primero'); return; }
                        setLoading(true);
                        const err = await resetPassword(email.trim());
                        setLoading(false);
                        if (err) { setError(err); }
                        else { setResetSent(true); setError(null); }
                      }}
                      style={{ marginTop: 16, width: '100%' }}
                    >
                      <Text style={{ fontSize: 13, color: Colors.brand, textAlign: 'center', fontFamily: 'Inter' }}>
                        {resetSent ? '✓ Email enviado. Revisa tu bandeja.' : '¿Olvidaste tu contraseña?'}
                      </Text>
                    </TouchableOpacity>
                  )}

                </>
              )}

            </ScrollView>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </View>
    </View>
  );
}

// ===== APP PRINCIPAL =====
function AppInner() {
  const { user, loading: authLoading, recoveryMode, signOut, locked, setLocked } = useAuth();
  const { onboarded, profile, profileLoadFailed, profileLoading, completeOnboarding, saveProfile } = useAppStorage();
  const [activeTab,     setActiveTab]    = useState<Tab>('hoy');
  const [configOpen,    setConfigOpen]   = useState(false);
  const [reconectando, setReconectando] = useState(false);
  const [splashTimedOut, setSplashTimedOut] = useState(false);
  // Timestamp of the last "exit" back press (Android double-tap-to-exit).
  const lastBackPressRef = React.useRef(0);

  // Hide splash screen once auth is resolved, with 5s safety timeout
  React.useEffect(() => {
    if (!authLoading) {
      SplashScreen.hideAsync().catch(() => {});
      return;
    }
    // Safety timeout: if auth never resolves, hide splash and show login
    const timer = setTimeout(() => {
      setSplashTimedOut(true);
      SplashScreen.hideAsync().catch(() => {});
    }, 5000);
    return () => clearTimeout(timer);
  }, [authLoading]);

  // Nutri without wearable: default to Tab 4
  React.useEffect(() => {
    if (profile?.isNutri && !profile?.wearableModel && activeTab !== 'nutri') {
      setActiveTab('nutri');
    }
  }, [profile?.isNutri, profile?.wearableModel]);
  const [searchOpen,    setSearchOpen]   = useState(false);
  const [showPaywall,  setShowPaywall]  = useState(false);
  const [paymentProcessing, setPaymentProcessing] = useState(false);
  const [showIAPDiag,  setShowIAPDiag]  = useState(false);
  const [diagTaps, setDiagTaps] = useState(0);
  const [purchasingId, setPurchasingId] = useState<string | null>(null);
  const [pendingOnboarding, setPendingOnboarding] = React.useState<null | { name: string; weight: string; height: string; age: string; goal: any; protGoal: string; wearableModel?: string; isNutri?: boolean; specialties?: string[] }>(null);
  const [healthCompletedOk, setHealthCompletedOk] = React.useState(false);
  const [healthFlowDone, setHealthFlowDone] = React.useState(false);
  const [redeemCode, setRedeemCode] = useState('');
  const [redeemLoading, setRedeemLoading] = useState(false);
  const [redeemError, setRedeemError] = useState('');
  const [redeemSuccess, setRedeemSuccess] = useState(false);
  // ── Feedback "¿Qué te frenó?" en el paywall de trial terminado (sin pago previo) ──
  // Secundario: aparece tras un delay (no compite con el CTA de suscripción; quien toca
  // suscribirse antes nunca lo ve). reason: enum estable en inglés; comment libre cap 280.
  const [lapsedReason, setLapsedReason] = useState<string | null>(null);
  const [lapsedComment, setLapsedComment] = useState('');
  const [lapsedSent, setLapsedSent] = useState(false);
  const [lapsedVisible, setLapsedVisible] = useState(false);
  const registrarRef = React.useRef<{ addFn: any; histFn: any; foods: any[] } | null>(null);
  const [progresoSection, setProgresoSection] = useState<'calorias' | 'proteina' | null>(null);

  // Legal screens
  const [legalScreen, setLegalScreen] = useState<'none' | 'privacy' | 'terms'>('none');

  // Versión mínima con bloqueo forzado (por tienda). FAIL-OPEN: cualquier fallo -> no bloquea.
  // Se chequea al arrancar y al volver a foreground. Web queda excluida (checkMinVersion lo maneja).
  const [forceUpdate, setForceUpdate] = useState<{ storeUrl: string | null; message: string | null } | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const run = async () => {
      const status = await checkMinVersion();
      if (cancelled) return;
      setForceUpdate(status.blocked ? { storeUrl: status.storeUrl, message: status.message } : null);
    };
    run();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') run(); });
    return () => { cancelled = true; sub.remove(); };
  }, []);

  // Apple Health flow state
  type HealthFlowStep = 'none' | 'source' | 'pre-permission' | 'connected' | 'partial' | 'denied' | 'settings' | 'no-device' | 'hc-unavailable';
  const [healthStep, setHealthStep] = useState<HealthFlowStep>('none');
  // Mirror of healthStep for async guards: an onAllow permission request can resolve AFTER the
  // user left the flow (back button, app backgrounded). Before applying the result we check this
  // ref — if the user is no longer on 'pre-permission', we drop the late result instead of
  // popping a health screen over the dashboard. Kept in sync via the effect below.
  const healthStepRef = React.useRef<HealthFlowStep>('none');
  React.useEffect(() => { healthStepRef.current = healthStep; }, [healthStep]);
  const [selectedBrand, setSelectedBrand] = useState<string>('');
  // Why Health Connect itself is the blocker (not a denied permission) — drives the copy/CTA
  // of the 'hc-unavailable' step: install vs update vs unsupported device.
  const [hcUnavailableReason, setHcUnavailableReason] = useState<'not_installed' | 'update_required' | 'unavailable'>('not_installed');
  const healthKit = useHealthKitShared();
  const { status: appWhoopStatus, connect: whoopConnectFn, disconnect: whoopDisconnectFn } = useWhoopAuth();
  const { isActive: subIsActive, isBillingRetry: subIsBillingRetry, sub, checkout, refresh: subRefresh, mpCheckoutPending, mpCheckoutDelayed, markMpCheckoutStarted } = useSubscription();

  // Flag: user initiated Whoop connection in this session (distinguishes fresh OAuth from mount-time token detection)
  const whoopConnectInitiatedRef = React.useRef(false);
  const userIAP = useIAP('user', () => {
    // After successful IAP purchase: refresh subscription state, then close paywall
    subRefresh().then(() => setShowPaywall(false));
  });

  // Set source to Whoop ONLY when user initiated a fresh connection this session.
  // Does NOT fire on mount when tokens preexist — the persisted source (loadSource) is the user's choice.
  React.useEffect(() => {
    if (appWhoopStatus === 'connected' && whoopConnectInitiatedRef.current) {
      whoopConnectInitiatedRef.current = false;
      healthKit.setSource('whoop');
      healthKit.setBrand('Whoop');
      // Write activeProvider to DB — explicit user choice. trackingMode vuelve a 'wearable':
      // conectar un wearable deja de seguir un objetivo (si estaba en modo target).
      if (profile) saveProfile({ ...profile, activeProvider: 'whoop', wearableModel: 'Whoop', trackingMode: 'wearable' });
    }
  }, [appWhoopStatus]);

  // Derive source from profile.activeProvider — DB is authoritative.
  // active_provider is only written on explicit user choice. Never inferred.
  // If null: source = null (no wearable), user sees prompt to select.
  React.useEffect(() => {
    if (!profile) return;
    // GUARD: never clear/change source while the profile load is in flight. On resume
    // from an external app (browser/IAP) the [user] effect can reset+reload the profile;
    // during that window activeProvider isn't authoritative and clearing source here
    // flashes "Sin wearable conectado" over live data. Only act on a settled profile.
    // (This is the third time distinct screens desynced by reading different sources —
    // the guard fixes this case; the foreground revalidation in useAppStorage keeps
    // activeProvider fresh so source recovers without a cold restart.)
    if (profileLoading) return;
    const dbProvider = profile.activeProvider;
    // DEFENSA: distinguir undefined ("no sé" — el caller no mandó el campo) de null ("no hay" —
    // desconexión explícita). Solo null explícito tumba source. undefined NO toca source: un
    // guardado parcial de Configuración que omite activeProvider NO debe desconectar el wearable.
    // (profileLoading no cubre esto porque setProfile es síncrono, no una carga en vuelo.)
    if (dbProvider === undefined) return; // "no sé" → no tocar source
    if (dbProvider === null) {
      // Provider borrado explícitamente (desconexión) — limpiar source.
      if (healthKit.source) {
        healthKit.setSource(null);
        healthKit.setBrand(null);
      }
      return;
    }
    // Set source to match DB provider
    if (healthKit.source !== dbProvider) {
      healthKit.setSource(dbProvider as any);
      healthKit.setBrand(profile.wearableModel || null);
    }
  }, [profile?.activeProvider, profileLoading]);

  // Magic link session: Supabase handles the token exchange via hash fragment
  // automatically through onAuthStateChange (SIGNED_IN event).
  // No manual processing needed — the redirect from /auth/v1/verify lands here with
  // #access_token=...&refresh_token=... which supabase-js picks up automatically.
  const [emailConfirmed, setEmailConfirmed] = useState(_wasEmailConfirm);
  const [linkExpired, setLinkExpired] = useState(_wasLinkExpired);
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    // Clean up any stale query params (legacy auth_token if someone bookmarked old link)
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth_token')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      captureError('Legacy auth_token param detected — this flow is removed', {
        level: 'warning', tags: { source: 'web_auth', flow: 'auth' },
      });
    }
    // Deep link: ?action=paywall opens subscription plans directly (from Android magic link)
    if (params.get('action') === 'paywall') {
      setShowPaywall(true);
      window.history.replaceState(null, '', window.location.pathname);
    }
    // Back from checkout (web): el webhook aún no confirmó. Dos señales:
    // - markMpCheckoutStarted(): si el usuario NO tiene sub activa, el gate muestra "Activando…"
    //   en vez del paywall de vencido mientras el webhook escribe la fila.
    // - paymentProcessing (banner): para el caso trial-vigente-que-paga, donde subIsActive=true y
    //   no se llega al gate "Activando…" — ahí el banner avisa dentro de las tabs. No coexisten.
    if (params.get('payment') === 'success') {
      markMpCheckoutStarted();
      setPaymentProcessing(true);
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, []);

  // Complete pending onboarding when health flow finishes successfully
  // DON'T call completeOnboarding yet — return to ScreenOnboarding at 'profile' step
  // so user fills name/weight/height/age first
  React.useEffect(() => {
    if (healthStep === 'none' && healthCompletedOk && pendingOnboarding && !onboarded) {
      // Health flow succeeded — user needs to fill profile now
      setHealthCompletedOk(false);
      setHealthFlowDone(true);
    }
    // Already onboarded user reconnecting from Config — update wearableModel
    if (healthStep === 'none' && healthCompletedOk && onboarded && profile) {
      setHealthCompletedOk(false);
      if (!profile.wearableModel || profile.wearableModel === '') {
        const brandName = healthKit.brand || 'Apple Salud';
        saveProfile({ ...profile, wearableModel: brandName });
      }
      setConfigOpen(true);
    }
  }, [healthStep, healthCompletedOk, pendingOnboarding, onboarded]);

  // Reset navegación al cambiar usuario
  React.useEffect(() => {
    setConfigOpen(false);
    setActiveTab('hoy');
  }, [user]);
  React.useEffect(() => {
    if (user) { identifyUser(user.id); setTelemetryUserId(user.id); }
    else { resetAnalytics(); setTelemetryUserId(null); }
  }, [user]);
  // Track app_opened: cold start on first mount, warm on background→active
  React.useEffect(() => {
    if (!user) return;
    const isCold = markColdStartTracked();
    trackAppOpened(isCold);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') trackAppOpened(false);
    });
    return () => sub.remove();
  }, [user]);
  React.useEffect(() => {
    // Set the Supabase user id as soon as there's a session, NOT gated on profile —
    // events fired early in the session (the ~2min repro window) were coming out anonymous
    // because profile hadn't loaded yet. Tags (role/wearable) get enriched once profile arrives.
    // setSentryUser only sends the id (no email — verified in sentry.ts).
    if (user) {
      setSentryUser(user.id, !!profile?.isNutri, healthKit.source);
    } else {
      clearSentryUser();
    }
  }, [user, profile, healthKit.source]);
  React.useEffect(() => { trackScreen(activeTab); }, [activeTab]);
  // Track non-tab screens for analytics context (prevents screen=null in events)
  React.useEffect(() => { if (healthStep !== 'none') trackScreen(`health_${healthStep}`); }, [healthStep]);
  React.useEffect(() => { if (configOpen) trackScreen('config'); }, [configOpen]);
  React.useEffect(() => { if (!onboarded && user) trackScreen('onboarding'); }, [onboarded, user]);
  React.useEffect(() => { if (showPaywall) trackScreen('paywall'); }, [showPaywall]);
  // Revelar "¿Qué te frenó?" tras un delay SOLO en trial terminado sin pago previo (expired +
  // expiresAt null + no nutri). No en preview manual, ni sub vencida de un pago, ni nutri. El
  // delay deja el CTA de suscripción para quien va directo a pagar; si se suscribe antes, no lo ve.
  const trialLapsedNeverPaid = onboarded && !subIsActive && !showPaywall
    && sub.status === 'expired' && sub.expiresAt === null
    && sub.source !== 'nutri' && sub.source !== 'nutri_unlinked';
  React.useEffect(() => {
    if (!trialLapsedNeverPaid) { setLapsedVisible(false); return; }
    const t = setTimeout(() => setLapsedVisible(true), 3500);
    return () => clearTimeout(t);
  }, [trialLapsedNeverPaid]);

  // Android back button handler
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const handler = () => {
      if (searchOpen) { setSearchOpen(false); return true; }
      if (legalScreen !== 'none') { setLegalScreen('none'); return true; }
      if (healthStep !== 'none') {
        // Android back retrocede UN paso del flujo (igual que el ‹ en pantalla), no sale entero.
        // Usa healthStepRef para leer el paso actual sin depender del closure.
        const step = healthStepRef.current;
        if (step === 'pre-permission') {
          setHealthStep('source');
        } else if (step === 'denied' || step === 'no-device' || step === 'hc-unavailable') {
          setHealthStep('pre-permission');
        } else if (step === 'partial') {
          // Todavía decidiendo → el retroceso natural es el selector.
          setHealthStep('source');
        } else if (step === 'connected') {
          // Estado terminal (ya conectó): no hay paso previo natural → sale del flujo.
          setHealthStep('none');
        } else {
          // step === 'source' (primer paso): replica su onBack — sale del flujo. En onboarding
          // vuelve al step de wearable; si ya onboarded, abre Config.
          if (!onboarded || pendingOnboarding) {
            setHealthStep('none');
          } else {
            setHealthStep('none'); setConfigOpen(true);
          }
        }
        return true;
      }
      if (configOpen) { setConfigOpen(false); return true; }
      if (reconectando) { setReconectando(false); return true; }
      if (activeTab !== 'hoy') { setActiveTab('hoy'); return true; }
      // Nothing else intercepted (HOY, paywall, onboarding, etc.): require a
      // double back to exit, with a brief toast between the two presses. Prevents
      // an accidental single tap from closing the app and losing progress.
      const now = Date.now();
      if (now - lastBackPressRef.current < DOUBLE_BACK_EXIT_MS) {
        return false; // second press within the window → let Android exit
      }
      lastBackPressRef.current = now;
      ToastAndroid.show('Toca de nuevo para salir', ToastAndroid.SHORT);
      return true; // first press → consume it, don't exit
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);
    return () => subscription.remove();
  }, [searchOpen, legalScreen, healthStep, configOpen, reconectando, activeTab, onboarded, pendingOnboarding]);

  const titles: Record<Tab, string> = {
    hoy: 'Hoy',
    progreso: 'Progreso',
    coach: 'Coach IA',
    nutri: 'Pacientes',
  };

  // Email confirmado — pantalla fija, MÁXIMA prioridad (antes de auth loading)
  if (emailConfirmed) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0A0C10', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
        <CrescenLogo size={26} />
        <View style={{ marginTop: 40, width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(47,191,113,0.12)', borderWidth: 1, borderColor: 'rgba(47,191,113,0.3)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
          <Text style={{ fontSize: 36, color: '#2FBF71' }}>✓</Text>
        </View>
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', marginBottom: 10 }}>Cuenta confirmada</Text>
        <Text style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 21, marginBottom: 28 }}>Tu email fue verificado exitosamente.{'\n'}Puedes volver a la app y cerrar esta página.</Text>
      </View>
    );
  }

  // Link expirado — también alta prioridad
  if (linkExpired) {
    return (
      <View style={{ flex: 1, backgroundColor: '#0A0C10', alignItems: 'center', justifyContent: 'center', padding: 28 }}>
        <CrescenLogo size={26} />
        <View style={{ marginTop: 40, width: 80, height: 80, borderRadius: 40, backgroundColor: 'rgba(245,165,36,0.12)', borderWidth: 1, borderColor: 'rgba(245,165,36,0.3)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
          <Text style={{ fontSize: 36 }}>⏱</Text>
        </View>
        <Text style={{ fontSize: 22, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', marginBottom: 10 }}>Link expirado</Text>
        <Text style={{ fontSize: 14, color: colors.textMuted, textAlign: 'center', lineHeight: 21, marginBottom: 28 }}>El link de confirmación expiró. Inicia sesión y te enviamos uno nuevo.</Text>
        <TouchableOpacity style={{ width: '100%', maxWidth: 400, height: 54, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center' }} onPress={() => setLinkExpired(false)}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: '#fff' }}>Ir a iniciar sesión</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Cargando auth
  if (authLoading && !splashTimedOut) {
    return null; // splash screen stays visible
  }

  // Versión mínima obligatoria — bloqueo duro, antes de todo lo demás.
  // Un bug grave puede estar en auth/perfil/sync, así que el gate va primero.
  // forceUpdate === null => no verificado o no bloqueado (fail-open: no bloquea).
  if (forceUpdate) return <ForceUpdateScreen storeUrl={forceUpdate.storeUrl} message={forceUpdate.message} />;

  // Recovery mode — mostrar formulario de nueva contraseña
  if (recoveryMode) return <ScreenResetPassword />;

  // Biometric lock screen
  if (locked && user) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <LockScreen onUnlock={() => setLocked(false)} onSignOut={signOut} />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Sin sesión → Login/Registro
  if (!user) {
    return <ScreenAuth />;
  }

  // Cargando perfil desde Supabase
  if (onboarded === null) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <View style={[s.safe, { alignItems: 'center', justifyContent: 'center', padding: 28 }]}>
            <ActivityIndicator color={Colors.brand} size="large" />
            {profileLoadFailed && (
              <Text style={{ color: colors.textMuted, fontSize: 13, textAlign: 'center', marginTop: 16, lineHeight: 20, fontFamily: 'Inter' }}>
                No pudimos cargar tu perfil.{'\n'}Revisa tu conexión a internet.
              </Text>
            )}
          </View>
        </View>
      </View>
    );
  }

  // Apple Health flow (priority over onboarding — user tapped Apple Watch)
  if (healthStep !== 'none') {
    const renderHealthScreen = () => {
      switch (healthStep) {
        case 'source':
          return (
            <SourcePickerScreen
              activeSource={healthKit.source}
              activeBrand={healthKit.brand}
              onBack={() => {
                // If still in onboarding flow, go back to wearable step in onboarding
                if (!onboarded || pendingOnboarding) {
                  setHealthStep('none');
                } else {
                  setHealthStep('none'); setConfigOpen(true);
                }
              }}
              onUseTarget={() => {
                // Sin wearable → modo objetivo. Dos contextos:
                //  · onboarding (pendingOnboarding): continuar al paso de perfil sin wearable;
                //    onComplete setea trackingMode='target' (sin provider). Reemplaza el footer
                //    "Continuar sin wearable" (2d: estaba duplicado con la fila "Sin wearable").
                //  · Config (onboarded): activar el modo objetivo YA en el perfil y volver.
                //    B1: si hay un wearable conectado, DESCONECTARLO primero (replica onDisconnect:
                //    limpia source/brand, revoca Whoop si corresponde, pone active_provider null) y
                //    recién setea trackingMode='target'. Así source cae a null y el modo objetivo se
                //    activa de verdad (isTargetMode exige source null en el cierre/sync). El selector
                //    ya pidió confirmación ("se desconectará {dispositivo}") antes de llamar acá. NO
                //    se toca la lógica de sync ni de cierre de Whoop: solo se reusa la desconexión.
                if (pendingOnboarding) {
                  setPendingOnboarding({ ...pendingOnboarding, wearableModel: '' });
                  setHealthFlowDone(true);
                  setHealthStep('none');
                } else {
                  const hadWearable = !!healthKit.source || appWhoopStatus === 'connected';
                  if (hadWearable) {
                    if (healthKit.source === 'whoop' || appWhoopStatus === 'connected') whoopDisconnectFn();
                    healthKit.setSource(null);
                    healthKit.setBrand(null);
                  }
                  if (profile) saveProfile({
                    ...profile,
                    ...(hadWearable ? { activeProvider: null, wearableModel: undefined } : {}),
                    trackingMode: 'target',
                  });
                  setHealthStep('none');
                  setConfigOpen(true);
                }
              }}
              onDisconnect={(onboarded && (healthKit.source || appWhoopStatus === 'connected')) ? () => {
                // Disconnect current wearable — clear everything
                healthKit.setSource(null);
                healthKit.setBrand(null);
                whoopDisconnectFn(); // Clear Whoop tokens
                if (profile) saveProfile({ ...profile, activeProvider: null, wearableModel: undefined });
                setHealthStep('none');
                setConfigOpen(true);
              } : undefined}
              onSelect={async (src, label) => {
              // DON'T set source/brand yet — only after permissions are granted
              if (src === 'apple' || src === 'health_connect') {
                setSelectedBrand(label || (Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud'));
                setHealthStep('pre-permission');
              } else {
                // Whoop: if tokens already exist (status 'connected'), reactivate without OAuth
                if (appWhoopStatus === 'connected') {
                  healthKit.setSource('whoop');
                  healthKit.setBrand('Whoop');
                  if (profile) saveProfile({ ...profile, activeProvider: 'whoop', wearableModel: 'Whoop', trackingMode: 'wearable' });
                  setHealthStep('none');
                } else {
                  // No tokens: start OAuth flow
                  whoopConnectInitiatedRef.current = true;
                  whoopConnectFn();
                  setHealthStep('none');
                }
              }
            }} />
          );
        case 'pre-permission':
          return (
            <HealthPrePermissionScreen brand={selectedBrand} context={onboarded ? 'config' : 'onboarding'} onBack={() => setHealthStep('source')} onOpenPlayStore={() => Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata')} onAllow={async () => {
              if (Platform.OS === 'android') {
                // Android: Health Connect permissions. NO 'syncing' screen — it synced nothing
                // (requestHealthConnectPermissions only opens the native HC dialog + reads
                // granted perms; the real data pull happens later in useWearableMetrics). The
                // native dialog covers the screen while open; the "Continuar" button shows a
                // spinner via handleAllow's try/finally, same as iOS. Abandonment guard: if the
                // user left the flow while the dialog was open, drop the late result.
                try {
                  const { getHealthConnectAvailability, requestHealthConnectPermissions } = require('./src/services/healthConnectService');
                  // Distinguish "HC app is the blocker" from "permission denied": if HC isn't
                  // installed / is outdated / unsupported, route to the install-or-unsupported
                  // screen (Play Store / no-op), NOT to the "activate permissions in Settings"
                  // copy, which would be wrong (there's nothing to activate yet).
                  const availability = await getHealthConnectAvailability();
                  if (healthStepRef.current !== 'pre-permission') return; // user left — drop result
                  if (availability !== 'available') {
                    trackEvent('wearable_connect_failed', undefined, { provider: 'health_connect', reason: `hc_${availability}` });
                    setHcUnavailableReason(availability);
                    setHealthStep('hc-unavailable');
                    return;
                  }
                  const result = await requestHealthConnectPermissions();
                  if (healthStepRef.current !== 'pre-permission') return; // user left — drop result
                  if (result === 'all') {
                    // Commit the connection the MOMENT HC confirms it (not on the dashboard
                    // button), so closing the app on 'connected' doesn't lose it. Capture wasWhoop
                    // BEFORE setSource (closures can go stale), same as iOS.
                    const wasWhoop = healthKit.source === 'whoop';
                    // PUNTO 1: escribir la marca en el cache ANTES de setSource. setSource dispara
                    // el primer sync de HC; si la marca (crescen_wearable_model_<user>) aún no está
                    // en cache ni en DB, ese sync la resuelve como "none" y se omite. Escribir el
                    // cache acá (antes del setSource que sigue) garantiza que el primer sync ya
                    // tenga la marca. saveProfile igual la persiste en DB después.
                    if (user && selectedBrand) { await writeBrandCache(user.id, selectedBrand); }
                    healthKit.setSource('health_connect');
                    healthKit.setBrand(selectedBrand || 'Health Connect');
                    if (wasWhoop) whoopDisconnectFn();
                    if (profile) saveProfile({ ...profile, activeProvider: 'health_connect', wearableModel: selectedBrand || 'Health Connect', trackingMode: 'wearable' });
                    trackEvent('wearable_connect_completed', undefined, { provider: 'health_connect' });
                    setHealthStep('connected');
                  } else if (result === 'partial') {
                    trackEvent('wearable_connect_failed', undefined, { provider: 'health_connect', reason: 'partial_no_calories' });
                    setHealthStep('partial');
                  } else if (result === 'unavailable') {
                    // HC client failed to initialize (not a denial) → route to the not-available
                    // screen, NOT to "no access". getSdkStatus said available but initialize()
                    // failed; treat it as unavailable so the copy matches reality.
                    trackEvent('wearable_connect_failed', undefined, { provider: 'health_connect', reason: 'hc_init_failed' });
                    setHcUnavailableReason('unavailable');
                    setHealthStep('hc-unavailable');
                  } else {
                    trackEvent('wearable_connect_failed', undefined, { provider: 'health_connect', reason: 'permission_denied' });
                    setHealthStep('denied');
                  }
                } catch {
                  if (healthStepRef.current !== 'pre-permission') return; // user left — drop result
                  trackEvent('wearable_connect_failed', undefined, { provider: 'health_connect', reason: 'init_error' });
                  setHealthStep('denied');
                }
              } else {
                // iOS: HealthKit permissions. NO 'syncing' screen — the reads are local and
                // <2s; the pre-permission button shows a spinner (authorizing) while we stay
                // here, then we jump straight to connected/partial/denied.
                // try/catch mirrors the Android branch: a throw (HealthKit unavailable on an
                // odd device, native module error) must land on 'denied', not leave the user
                // stuck on pre-permission with a reset button that looks inert.
                // Commit the connection the MOMENT HealthKit confirms it (not on the
                // "Ir al dashboard" button). If the user closes the app on the 'connected'
                // screen before tapping the button, the source is already persisted to
                // SecureStore (and DB if online) → reopening lands on the dashboard with Apple
                // active, instead of losing the whole flow. setSource/setBrand write locally;
                // saveProfile writes to Supabase but never throws (logs to Sentry + still
                // updates in-memory state), so a network failure here leaves the source
                // connected locally and the DB write retried on the next profile save.
                const commitAppleConnection = () => {
                  const wasWhoop = healthKit.source === 'whoop';
                  healthKit.setSource('apple');
                  healthKit.setBrand(selectedBrand || 'Apple Salud');
                  if (wasWhoop) whoopDisconnectFn();
                  if (profile) saveProfile({ ...profile, activeProvider: 'apple', wearableModel: selectedBrand || 'Apple Salud', trackingMode: 'wearable' });
                };
                try {
                  const result = await healthKit.requestPerms();
                  // Abandonment guard: if the user left the flow while the native sheet was up,
                  // drop the late result instead of popping a health screen over the dashboard.
                  if (healthStepRef.current !== 'pre-permission') return;
                  if (result === 'granted_all') {
                    await healthKit.startSync();
                    commitAppleConnection();
                    trackEvent('wearable_connect_completed', undefined, { provider: 'apple_health' });
                    setHealthStep('connected');
                  } else if (result === 'core_met') {
                    await healthKit.startSync();
                    commitAppleConnection();
                    trackEvent('wearable_connect_completed', undefined, { provider: 'apple_health', partial: true });
                    setHealthStep('connected');
                  } else if (result === 'granted_some') {
                    await healthKit.startSync();
                    trackEvent('wearable_connect_completed', undefined, { provider: 'apple_health', partial: true });
                    setHealthStep('partial');
                  } else {
                    trackEvent('wearable_connect_failed', undefined, { provider: 'apple_health', reason: 'permission_denied' });
                    setHealthStep('denied');
                  }
                } catch {
                  if (healthStepRef.current !== 'pre-permission') return;
                  trackEvent('wearable_connect_failed', undefined, { provider: 'apple_health', reason: 'request_error' });
                  setHealthStep('denied');
                }
              }
            }} />
          );
        case 'connected':
          return <HealthConnectedScreen onContinue={() => {
            // Both platforms now commit the connection in onAllow (the moment the OS confirms
            // permission), so closing the app on this screen doesn't lose it. Here it's
            // navigation only.
            setHealthCompletedOk(true);
            setHealthStep('none');
          }} brand={selectedBrand} perms={healthKit.perms}
          onRevalidate={async () => {
            // On foreground: the ONLY thing that justifies expelling the user from "conectado" is
            // that they REVOKED the calorie read permission. We do NOT use requestPerms here —
            // its 'denied' fires both on revocation AND on a zero data probe (common after a
            // suspend/resume, or early in the day: that's the normal "conectado sin datos aún"
            // state, already handled in HOY). Using it sent the user to "Sin acceso" on a mere
            // transient empty read (the bug reported twice).
            //
            // Decision is based on the PERMISSION, not the data. And because getGrantedPermissions
            // can return empty TRANSITORILY right after a resume (indistinguishable from a real
            // revocation on a single read), we RETRY ONCE before concluding revocation. Only if
            // BOTH reads lack the calorie permission do we route to denied. On doubt → do NOT
            // expel: a false "conectado" self-corrects (the sync detects sustained zero reads →
            // needsReconnect), while a false "Sin acceso" alarms a user who is actually connected.
            // Android (HC) only — on iOS this screen's revalidation keeps the old behavior path.
            if (Platform.OS !== 'android') return;
            const hasCaloriePerm = async (): Promise<boolean | 'uninit'> => {
              const { initHealthConnect } = require('./src/services/healthConnectService');
              const initialized = await initHealthConnect();
              if (!initialized) return 'uninit'; // client not ready → not a revocation signal
              const HC = require('react-native-health-connect');
              const granted: { accessType: string; recordType: string }[] = await HC.getGrantedPermissions();
              return granted.some(p => p.accessType === 'read' && (p.recordType === 'TotalCaloriesBurned' || p.recordType === 'ActiveCaloriesBurned'));
            };
            try {
              const first = await hasCaloriePerm();
              if (first === true || first === 'uninit') return; // has permission, or client not ready → stay connected
              // First read shows no calorie permission → could be a transient empty read. Retry once.
              const second = await hasCaloriePerm();
              if (second === true || second === 'uninit') return; // transient → stay connected
              // Both reads confirm no calorie permission → real revocation.
              setHealthStep('denied');
            } catch {
              // A throw is not a revocation signal → stay on 'connected', let the sync retry.
            }
          }} />;
        case 'partial':
          return (
            <HealthPartialScreen
              perms={healthKit.perms}
              activeCount={healthKit.activeCount}
              onOpenSettings={() => healthKit.openHealthSettings()}
              onChangeWearable={() => setHealthStep('source')}
              onContinue={() => { healthKit.setSource(Platform.OS === 'android' ? 'health_connect' : 'apple'); healthKit.setBrand(selectedBrand || (Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud')); setHealthCompletedOk(true); setHealthStep('none'); }}
              onSkip={() => { setHealthCompletedOk(true); setHealthStep('none'); }}
              onRevalidate={async () => {
                const result = await healthKit.requestPerms();
                if (result === 'granted_all' || result === 'core_met') {
                  await healthKit.startSync();
                  setHealthStep('connected');
                }
                return result;
              }}
            />
          );
        case 'denied': {
          // Shared commit: reaching 'connected' from the denied screen (retry OR foreground
          // revalidation) must persist the connection too — the onAllow commit was skipped on
          // this path. Capture wasWhoop before setSource, like onAllow.
          const provider = Platform.OS === 'android' ? 'health_connect' : 'apple';
          const brandName = selectedBrand || (Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud');
          const commitHealthConnection = () => {
            const wasWhoop = healthKit.source === 'whoop';
            healthKit.setSource(provider as any);
            healthKit.setBrand(brandName);
            if (wasWhoop) whoopDisconnectFn();
            if (profile) saveProfile({ ...profile, activeProvider: provider as any, wearableModel: brandName, trackingMode: 'wearable' });
          };
          const revalidate = async () => {
            const result = await healthKit.requestPerms();
            if (result === 'granted_all' || result === 'core_met') { await healthKit.startSync(); commitHealthConnection(); setHealthStep('connected'); }
            else if (result === 'granted_some') { await healthKit.startSync(); setHealthStep('partial'); }
            else setHealthStep('denied');
          };
          return (
            <HealthDeniedScreen
              onBack={() => setHealthStep('pre-permission')}
              onOpenSettings={() => healthKit.openHealthSettings()}
              onUseWhoop={() => { healthKit.setSource('whoop'); setHealthStep('none'); setReconectando(true); }}
              onSkip={() => { setHealthCompletedOk(true); setHealthStep('none'); }}
              onRetry={revalidate}
              onForeground={async () => {
                // Back from Settings: re-check permissions and advance on its own if granted.
                // Guard so a late result doesn't fire after the user navigated away.
                if (healthStepRef.current !== 'denied') return;
                await revalidate();
              }}
            />
          );
        }
        case 'no-device':
          return (
            <HealthDeniedScreen
              noDevice
              onBack={() => setHealthStep('pre-permission')}
              onOpenSettings={() => healthKit.openHealthSettings()}
              onUseWhoop={() => { healthKit.setSource('whoop'); setHealthStep('none'); setReconectando(true); }}
              onSkip={() => { setHealthCompletedOk(true); setHealthStep('none'); }}
              onRetry={async () => {
                // No 'syncing' screen on either platform now; the button shows its own feedback.
                await healthKit.startSync();
                const hasData = healthKit.perms && (
                  healthKit.perms.active === 'active' ||
                  healthKit.perms.basal === 'active' ||
                  healthKit.perms.sleep === 'active'
                );
                setHealthStep(hasData ? 'none' : 'no-device');
              }}
            />
          );
        case 'hc-unavailable':
          return (
            <HealthDeniedScreen
              hcAvailability={hcUnavailableReason}
              onBack={() => setHealthStep('pre-permission')}
              onOpenSettings={() => healthKit.openHealthSettings()}
              onOpenPlayStore={() => Linking.openURL('https://play.google.com/store/apps/details?id=com.google.android.apps.healthdata')}
              onUseWhoop={() => { healthKit.setSource('whoop'); setHealthStep('none'); setReconectando(true); }}
              onSkip={() => { setHealthCompletedOk(true); setHealthStep('none'); }}
              onRetry={() => {
                // After installing/updating HC, re-run the whole onAllow (which re-checks
                // availability and then requests permissions). Going back to pre-permission is
                // the simplest re-entry; the user taps "Continuar" again.
                setHealthStep('pre-permission');
              }}
              onForeground={async () => {
                // Came back from Play Store: re-check availability. If HC is now usable, leave
                // this dead-end screen and return to pre-permission so the user can finish.
                // Guard against acting on a late result if the user already navigated away.
                if (healthStepRef.current !== 'hc-unavailable') return;
                const { getHealthConnectAvailability } = require('./src/services/healthConnectService');
                const availability = await getHealthConnectAvailability();
                if (healthStepRef.current !== 'hc-unavailable') return;
                if (availability === 'available') setHealthStep('pre-permission');
                else setHcUnavailableReason(availability); // still blocked — refresh the reason/copy
              }}
            />
          );
        case 'settings':
          return (
            <DataSourceSettingsScreen
              source={healthKit.source}
              wearableModel={profile?.wearableModel}
              perms={healthKit.perms}
              activeCount={healthKit.activeCount}
              onBack={() => { setHealthStep('none'); setConfigOpen(true); }}
              onSyncNow={() => {
                if (healthKit.source === 'apple') {
                  // Apple: re-sync HealthKit directly. No 'syncing' screen (local, <2s) —
                  // go straight back to connected when the local reads finish.
                  healthKit.startSync().then(() => setHealthStep('connected'));
                } else if (healthKit.source === 'whoop' || appWhoopStatus === 'connected') {
                  // Whoop: already connected, nothing to re-auth — just go back (useWearableMetrics auto-refreshes)
                  setHealthStep('none'); setConfigOpen(true);
                } else {
                  // Not connected → SourcePicker
                  setHealthStep('source');
                }
              }}
              onDisconnect={() => { healthKit.setSource(null); setHealthStep('none'); setConfigOpen(true); }}
            />
          );
        default: return null;
      }
    };
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            {renderHealthScreen()}
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Con sesión pero sin onboarding
  if (!onboarded) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <ScreenOnboarding
              initialStep={
                (healthCompletedOk || healthFlowDone)
                  ? (pendingOnboarding?.isNutri && !pendingOnboarding?.wearableModel ? 'nutri-name' : 'profile')
                  : (pendingOnboarding ? 'wearable' : undefined)
              }
              initialIsNutri={pendingOnboarding?.isNutri}
              initialWearableModel={pendingOnboarding?.wearableModel}
              initialName={user?.user_metadata?.full_name || user?.user_metadata?.name || undefined}
              onLinked={() => subRefresh()}
              onComplete={(name, weight, height, age, goal, protGoal, wearableModel, isNutri, specialties) => {
                const cid    = Platform.OS === 'web' ? localStorage.getItem('whoop_client_id')     ?? '' : '';
                const cs     = Platform.OS === 'web' ? localStorage.getItem('whoop_client_secret') ?? '' : '';
                const tokens = Platform.OS === 'web' ? localStorage.getItem('whoop_tokens')        ?? '' : '';
                // Resolve the active provider from the ACTUAL connection, so completeOnboarding
                // persists it (the fix for active_provider=NULL after Whoop onboarding). General,
                // not Whoop-only: Whoop is evidenced by live tokens (appWhoopStatus), Apple/HC by
                // the picked brand + platform. null when no wearable (nutri / skipped).
                const resolvedBrand = wearableModel || pendingOnboarding?.wearableModel || '';
                const resolvedProvider: 'whoop' | 'apple' | 'health_connect' | null =
                  appWhoopStatus === 'connected'
                    ? 'whoop'
                    : resolvedBrand
                      ? (Platform.OS === 'android' ? 'health_connect' : 'apple')
                      : null;
                const resolvedModel = resolvedProvider === 'whoop' ? 'Whoop' : resolvedBrand;
                // Deportista que saltó el wearable (sin provider y no nutri) → modo objetivo: seguirá
                // un objetivo de calorías. Define el número en HOY/Config (prompt "Define tu objetivo").
                // Con provider, completeOnboarding ya fuerza 'wearable'. El nutri no usa este modo.
                const trackingMode: 'wearable' | 'target' = (!resolvedProvider && !isNutri) ? 'target' : 'wearable';
                completeOnboarding({ name, weight, height, age, goal, protGoal, wearableModel: resolvedModel, activeProvider: resolvedProvider, trackingMode }, cid, cs, tokens, isNutri, specialties);
                setPendingOnboarding(null);
                setHealthFlowDone(false);
                setConfigOpen(false);
              }}
              onSelectApple={(name, weight, height, age, goal, protGoal, isNutri, specialties, brand) => {
                const brandLabel = brand || (Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud');
                setPendingOnboarding({ name, weight, height, age, goal, protGoal, wearableModel: brandLabel, isNutri, specialties });
                setSelectedBrand(brandLabel);
                setHealthStep('pre-permission');
              }}
              onSignOut={signOut}
            />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Reconectar Whoop (onboarding parcial solo step 2)
  if (reconectando) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <ScreenOnboarding
              reconectarMode
              onComplete={() => {
                const cid    = Platform.OS === 'web' ? localStorage.getItem('whoop_client_id')     ?? '' : '';
                const cs     = Platform.OS === 'web' ? localStorage.getItem('whoop_client_secret') ?? '' : '';
                const tokens = Platform.OS === 'web' ? localStorage.getItem('whoop_tokens')        ?? '' : '';
                // Usar el perfil existente, solo actualizar tokens Whoop
                const p = profile ?? { weight: '75', height: '175', age: '30', goal: 'deficit' as const, protGoal: '150' };
                completeOnboarding(p, cid, cs, tokens);
                setReconectando(false);
              }}
              onCancel={() => setReconectando(false)}
              onSelectApple={() => { setReconectando(false); setHealthStep('pre-permission'); }}
            />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Nutri checkout — when nutri manually opens paywall from config
  if (showPaywall && profile?.isNutri && subIsActive) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <NutriScreen onOpenConfig={() => { setShowPaywall(false); setConfigOpen(true); }} onLogout={signOut} initialScreen="checkout" onCloseCheckout={() => setShowPaywall(false)} />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Compra en curso: mientras el pago se confirma pero la fila aún no está escrita, useSubscription
  // lee "sin fila" → status expired/trial y el gate de abajo mostraría el paywall a un usuario que
  // ACABA de pagar. La señal es el estado REAL del pago, no un timeout:
  //   - iOS IAP: userIAP.purchasing (compra client-side en vuelo).
  //   - Android/web MP: mpCheckoutPending (volvió del checkout; el webhook server-side aún no llegó).
  // Solo aplica si la suscripción todavía no figura activa y no es el preview manual del paywall.
  // Misma pantalla "Activando…" para ambos; el copy cambia según el proveedor.
  if ((userIAP.purchasing || mpCheckoutPending) && !subIsActive && onboarded && !showPaywall) {
    // Copy del proveedor. MP demorado (mpCheckoutDelayed) muestra un texto distinto que reconoce
    // la espera y ofrece contacto, SIN alarmar y SIN dejar de esperar (el poll sigue).
    const activatingTitle = mpCheckoutDelayed ? 'Seguimos esperando la confirmación' : 'Activando tu suscripción…';
    const activatingMsg = userIAP.purchasing
      ? 'Estamos confirmando tu compra con Apple. Puede tardar unos segundos.'
      : mpCheckoutDelayed
        ? 'Tu pago puede tardar unos minutos. Si ya lo completaste y no se activa, escríbenos a contact@crescen.app.'
        : 'Estamos confirmando tu pago. Puede tardar unos segundos.';
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={[s.safe]} edges={['top']}>
            <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32, gap: 16 }}>
              {!mpCheckoutDelayed && <ActivityIndicator size="large" color={colors.brand} />}
              <Text style={{ fontSize: 16, color: colors.textPrimary, fontFamily: 'Inter', fontWeight: '600', textAlign: 'center' }}>{activatingTitle}</Text>
              <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter', textAlign: 'center', lineHeight: 19 }}>{activatingMsg}</Text>
            </View>
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Fallo de validación de una compra IAP (iOS): la compra terminó (no purchasing) pero quedó
  // un error y la suscripción no figura activa. NO mostrar el paywall de "expirado" — eso afirma
  // una causa falsa (que la sub venció) a alguien que acaba de intentar pagar. Mostrar que la
  // COMPRA no se pudo validar, sin afirmar por qué (misma lección que el "revisa tu conexión").
  // Solo aplica si hay error real de la compra; un usuario genuinamente vencido tiene error=null
  // y cae al paywall normal de abajo.
  if (userIAP.error && !userIAP.purchasing && !subIsActive && onboarded && !showPaywall) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={[s.safe]} edges={['top']}>
            <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32, gap: 16 }}>
              <Text style={{ fontSize: 18, color: colors.textPrimary, fontFamily: 'Inter', fontWeight: '700', textAlign: 'center' }}>No pudimos validar tu compra</Text>
              <Text style={{ fontSize: 14, color: colors.textSecondary, fontFamily: 'Inter', textAlign: 'center', lineHeight: 20 }}>
                No pudimos validar tu compra. Si el cargo aparece en tu cuenta de Apple, escríbenos y lo resolvemos.
              </Text>
              <Pressable style={{ marginTop: 8, backgroundColor: colors.brand, borderRadius: 15, height: 52, paddingHorizontal: 32, alignItems: 'center', justifyContent: 'center' }} onPress={() => userIAP.restore()}>
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Reintentar</Text>
              </Pressable>
              <Pressable style={{ marginTop: 4 }} onPress={signOut}>
                <Text style={{ fontSize: 13, color: colors.textMuted, fontFamily: 'Inter' }}>Cerrar sesión</Text>
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // ─── Billing retry: Apple no pudo cobrar y el grace period terminó. Pantalla propia,
  // no el paywall de expirado. El usuario debe arreglar el pago en App Store, no resuscribirse.
  if (subIsBillingRetry && (sub.paymentChannel === 'apple_iap' || sub.paymentChannel === 'mercadopago') && onboarded) {
    const [billingRevalidating, setBillingRevalidating] = React.useState(false);
    const handleRevalidate = async () => {
      setBillingRevalidating(true);
      await subRefresh();
      setBillingRevalidating(false);
    };
    const isMP = sub.paymentChannel === 'mercadopago';
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32 }}>
              <View style={{ width: 56, height: 56, borderRadius: 16, backgroundColor: 'rgba(245,165,36,0.10)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
                <Svg width={26} height={26} viewBox="0 0 24 24"><Path d="M12 2L2 21h20L12 2z" fill="none" stroke={colors.warn} strokeWidth={2} strokeLinejoin="round" /><Path d="M12 9v5M12 17.5v.5" stroke={colors.warn} strokeWidth={2} strokeLinecap="round" /></Svg>
              </View>
              <Text style={{ fontSize: 22, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', marginBottom: 12, fontFamily: 'Inter' }}>
                No pudimos cobrar tu suscripción
              </Text>
              <Text style={{ fontSize: 15, color: colors.textSecondary, textAlign: 'center', lineHeight: 22, marginBottom: 32, fontFamily: 'Inter' }}>
                {isMP ? 'Actualiza tu medio de pago en MercadoPago.' : 'Actualiza tu método de pago en App Store.'}
              </Text>
              <View style={{ width: '100%', maxWidth: 300, gap: 12 }}>
                <PrimaryButton
                  label="Gestionar suscripción"
                  onPress={() => Linking.openURL(isMP
                    ? 'https://www.mercadopago.cl/hub/panel/subscriptions'
                    : 'itms-apps://apps.apple.com/account/subscriptions')}
                />
                <Pressable
                  onPress={handleRevalidate}
                  disabled={billingRevalidating}
                  style={{ height: 52, borderRadius: 15, borderWidth: 1, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', opacity: billingRevalidating ? 0.5 : 1 }}
                >
                  <Text style={{ fontSize: 16, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' }}>
                    {billingRevalidating ? 'Verificando…' : 'Ya lo actualicé'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Paywall — trial expirado o suscripción pausada/cancelada o manual trigger
  if ((!subIsActive || showPaywall) && onboarded) {
    // When manually triggered during active trial, show different title and allow dismiss
    const isManualPreview = showPaywall && subIsActive;
    const isNutriUnlinked = !isManualPreview && (sub.source === 'nutri' || sub.source === 'nutri_unlinked') && sub.status === 'expired';
    const hadPaidPlan = !isManualPreview && !isNutriUnlinked && sub.status === 'expired' && sub.expiresAt !== null;
    const title = isManualPreview ? 'Elige tu plan'
      : isNutriUnlinked ? 'Tu nutricionista te desvinculó'
      : hadPaidPlan ? 'Suscripción vencida'
      : 'Tu trial terminó';
    const message = isManualPreview
      ? 'Tu trial sigue activo. Revisa los planes disponibles para cuando termine.'
      : isNutriUnlinked
        ? 'Para seguir usando Crescen, elige tu plan. Tu data se mantiene intacta.'
      : hadPaidPlan
        ? 'Tu suscripción expiró. Renueva tu plan para seguir usando Crescen.'
        : 'Para seguir usando Crescen, elige tu plan. Toda tu data se mantiene intacta.';

    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={[s.safe]} edges={['top']}>
            <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 32, paddingVertical: 28 }} keyboardShouldPersistTaps="handled">
            {isManualPreview && (
              <Pressable style={{ position: 'absolute', top: 50, right: 20, zIndex: 10, padding: 8 }} onPress={() => setShowPaywall(false)}>
                <Text style={{ fontSize: 16, color: colors.textMuted, fontFamily: 'Inter' }}>✕ Cerrar</Text>
              </Pressable>
            )}
            <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: hadPaidPlan ? 'rgba(245,165,36,0.12)' : isManualPreview ? 'rgba(62,120,214,0.12)' : 'rgba(226,35,26,0.12)', borderWidth: 1, borderColor: hadPaidPlan ? 'rgba(245,165,36,0.3)' : isManualPreview ? 'rgba(62,120,214,0.3)' : 'rgba(226,35,26,0.3)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
              <Text style={{ fontSize: 36 }}>{hadPaidPlan ? '⚠' : isManualPreview ? '📋' : '⏱'}</Text>
            </View>
            <Pressable onPress={() => { setDiagTaps(t => { const n = t + 1; if (n >= 5) { setShowIAPDiag(v => !v); return 0; } return n; }); }}>
              <Text style={{ fontSize: 24, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', marginBottom: 10, fontFamily: 'Inter' }}>{title}</Text>
            </Pressable>
            <Text style={{ fontSize: 15, color: colors.textMuted, textAlign: 'center', lineHeight: 22, marginBottom: 28, fontFamily: 'Inter' }}>
              {message}
            </Text>

            {/* Current-plan context line — sits above the cards (not in them, so it
                never reads as a selectable option). Uses data already in `sub`; no
                fetch. Shown on iOS, web AND Android (Android has no cards but the user
                is about to leave to the web to pay — knowing their plan matters more
                there). Variants:
                  - hadPaidPlan:   they paid before → show plan + expiry date.
                  - isNutriUnlinked: they were on a nutritionist (no own paid plan).
                  - isManualPreview: active trial preview → show trial + days left.
                  - "trial terminó" (else): OMITTED ON PURPOSE. In that branch sub.plan
                    defaults to 'coach' from the no-row path of useSubscription, but the
                    user NEVER paid for it — it was the trial default. Saying "tu plan
                    anterior: Pro + Coach" would be a lie. Someone who just used the app
                    for 7 days already knows what they tried; there's nothing to recall.
                    DO NOT "complete" this line for the trial-expired case. */}
            {(() => {
              const planLabel = sub.plan === 'coach' || sub.plan === 'byo' ? 'Pro + Coach' : sub.plan === 'pro' ? 'Pro' : null;
              let contextLine: string | null = null;
              if (hadPaidPlan && planLabel) {
                contextLine = sub.expiresAt
                  ? `Tu plan anterior: ${planLabel} · venció el ${utcToLocalDateKey(sub.expiresAt)}`
                  : `Tu plan anterior: ${planLabel}`;
              } else if (isNutriUnlinked) {
                contextLine = 'Estabas con tu nutricionista';
              } else if (isManualPreview && planLabel) {
                contextLine = `Estás en tu trial · ${planLabel} · quedan ${sub.daysLeft} días`;
              }
              // else ("trial terminó"): intentionally no line — see comment above.
              if (!contextLine) return null;
              return (
                <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', marginBottom: 20, fontFamily: 'Inter' }}>
                  {contextLine}
                </Text>
              );
            })()}

            {Platform.OS === 'web' ? (
              <>
                {/* Plan Pro */}
                <View style={{ width: '100%', backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 18, padding: 18, marginBottom: 12 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <View>
                      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Pro</Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' }}>Sin coach IA</Text>
                    </View>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>$4.990<Text style={{ fontSize: 12, color: colors.textMuted }}>/mes</Text></Text>
                  </View>
                  <Pressable
                    style={{ height: 44, borderWidth: 1.5, borderColor: colors.textMuted, borderRadius: 15, alignItems: 'center', justifyContent: 'center' }}
                    onPress={() => checkout('pro')}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Elegir Pro</Text>
                  </Pressable>
                </View>
                {/* Plan Pro + Coach — lighter red than before: the "Recomendado" badge
                    now explains the accent, so the strong fill (that read like a
                    selected state) is dialed down. Border stays as a subtle accent. */}
                <View style={{ width: '100%', backgroundColor: colors.bgCard, borderWidth: 1.5, borderColor: 'rgba(226,35,26,0.28)', borderRadius: 18, padding: 18 }}>
                  <Text style={s.recommendedBadge}>RECOMENDADO</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <View>
                      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Pro + Coach</Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' }}>Con IA integrada</Text>
                    </View>
                    <Text style={{ fontSize: 18, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>$9.990<Text style={{ fontSize: 12, color: colors.textMuted }}>/mes</Text></Text>
                  </View>
                  <Pressable
                    style={{ height: 44, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }}
                    onPress={() => checkout('coach')}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Elegir Pro + Coach</Text>
                  </Pressable>
                </View>
              </>
            ) : Platform.OS === 'ios' ? (
              /* iOS: Plan cards with IAP */
              <>
                {userIAP.loading ? (
                  <ActivityIndicator color={colors.brand} style={{ marginVertical: 20 }} />
                ) : userIAP.products.length === 0 ? (
                  <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', marginVertical: 20, fontFamily: 'Inter' }}>No se pudieron cargar los planes. Intenta de nuevo más tarde.</Text>
                ) : (
                  <>
                    {userIAP.products.map(product => {
                      const isRecommended = product.productId === 'crescen_pro_coach_monthly';
                      return (
                      // Lighter red than before: the "Recomendado" badge explains the
                      // accent, so the strong fill (that read like a selected state) is
                      // dialed down. Border stays a subtle accent. Same as web.
                      <View key={product.productId} style={{ width: '100%', backgroundColor: colors.bgCard, borderWidth: isRecommended ? 1.5 : 1, borderColor: isRecommended ? 'rgba(226,35,26,0.28)' : colors.borderStrong, borderRadius: 18, padding: 18, marginBottom: 12 }}>
                        {isRecommended && <Text style={s.recommendedBadge}>RECOMENDADO</Text>}
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                          <View>
                            <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>{product.productId === 'crescen_pro_monthly' ? 'Pro' : 'Pro + Coach'}</Text>
                            <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' }}>Suscripción mensual · {product.productId === 'crescen_pro_monthly' ? 'Sin coach IA' : 'Con IA integrada'}</Text>
                          </View>
                          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>
                            {product.localizedPrice}<Text style={{ fontSize: 11, color: colors.textMuted }}>/mes</Text>
                          </Text>
                        </View>
                        <Pressable
                          style={[{ height: 44, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, (userIAP.purchasing && purchasingId !== product.productId) && { opacity: 0.3 }, (userIAP.purchasing && purchasingId === product.productId) && { opacity: 0.7 }]}
                          onPress={() => { setPurchasingId(product.productId); userIAP.purchase(product.productId); }}
                          disabled={userIAP.purchasing}
                        >
                          <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>{userIAP.purchasing && purchasingId === product.productId ? 'Procesando...' : `Suscribirse a ${product.productId === 'crescen_pro_monthly' ? 'Pro' : 'Pro + Coach'}`}</Text>
                        </Pressable>
                      </View>
                      );
                    })}
                  </>
                )}
                {/* Auto-renew + legal disclosure — required by Apple Guideline 3.1.2(c) */}
                <Text style={{ fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 16, fontFamily: 'Inter', marginTop: 4 }}>
                  El pago se cargará a tu cuenta de Apple ID al confirmar la compra. La suscripción se renueva automáticamente por el mismo período y precio, salvo que se cancele al menos 24 horas antes del fin del período actual. Puedes gestionar o cancelar en los Ajustes de tu Apple ID.
                </Text>
                <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, marginTop: 8 }}>
                  <Pressable onPress={() => Linking.openURL('https://crescen.app/terminos.html')}>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textDecorationLine: 'underline', fontFamily: 'Inter' }}>Términos de uso</Text>
                  </Pressable>
                  <Pressable onPress={() => Linking.openURL('https://crescen.app/privacidad.html')}>
                    <Text style={{ fontSize: 11, color: colors.textMuted, textDecorationLine: 'underline', fontFamily: 'Inter' }}>Política de privacidad</Text>
                  </Pressable>
                </View>
                {userIAP.error && <Text style={{ fontSize: 12, color: colors.brand, textAlign: 'center', marginTop: 8 }}>{userIAP.error}</Text>}
                {/* ON-SCREEN DIAGNOSTIC — tap title 5 times to toggle */}
                {showIAPDiag && userIAP.diagnostic && (
                  <View style={{ width: '100%', backgroundColor: 'rgba(62,120,214,0.08)', borderWidth: 1, borderColor: 'rgba(62,120,214,0.3)', borderRadius: 12, padding: 12, marginTop: 12 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#3E78D6', marginBottom: 6, fontFamily: 'JetBrains Mono' }}>DIAGNÓSTICO IAP (build 45)</Text>
                    <Text style={{ fontSize: 10, color: colors.textSecondary, fontFamily: 'JetBrains Mono', lineHeight: 16 }}>
                      {`Productos: ${userIAP.diagnostic.productsFound}\n${userIAP.diagnostic.productDetails || '(vacío)'}\n\nFlujo compra: ${userIAP.diagnostic.purchaseFlow || '(sin actividad)'}\n\nError: ${userIAP.diagnostic.error || 'ninguno'}`}
                    </Text>
                  </View>
                )}
              </>
            ) : (
              /* Android: solo link a web (Google Play policy) */
              <Touchable
                style={{ width: '100%', height: 54, backgroundColor: '#E2231A', borderRadius: 16, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 }}
                onPress={async () => {
                  // ⚠️ DEPENDENCIA: este flujo usa create-web-session que genera un magic link.
                  // Si se reactiva "Confirm email" en Supabase Auth (Dashboard → Auth → Providers → Email),
                  // el verify endpoint puede rechazar el magic link para usuarios con email no confirmado.
                  // Resultado: el fallback se activa y el usuario tiene que loguearse de nuevo en la web.
                  // Antes de reactivar la confirmación, agregar un guard aquí que avise al usuario
                  // "Confirma tu email primero" en vez de intentar el magic link.
                  try {
                    const res = await authFetch('/functions/v1/create-web-session', {});
                    if (res) {
                      const data = await res.json();
                      if (data?.url) {
                        Linking.openURL(data.url);
                      } else {
                        // Fallback: open without session (user will need to login)
                        captureError('create-web-session failed: ' + (data?.error || 'no url'), {
                          level: 'warning', tags: { source: 'paywall_android' },
                        });
                        Linking.openURL('https://crescen.app/app?action=paywall');
                      }
                    } else {
                      Linking.openURL('https://crescen.app/app?action=paywall');
                    }
                  } catch (e) {
                    captureError(e instanceof Error ? e : new Error(String(e)), {
                      level: 'warning', tags: { source: 'paywall_android' },
                    });
                    Linking.openURL('https://crescen.app/app?action=paywall');
                  }
                }}
              >
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Activar en crescen.app</Text>
              </Touchable>
            )}

            {/* Vincular con nutricionista — inline compact */}
            {isNutriUnlinked && (
              <View style={{ marginTop: 16, width: '100%' }}>
                <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', marginBottom: 8, fontFamily: 'Inter' }}>¿Tienes un código de nutricionista?</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={{ flex: 1, height: 44, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 13, paddingHorizontal: 14, fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700', color: colors.textPrimary, textAlign: 'center', letterSpacing: 3 }}
                    placeholder="CÓDIGO"
                    placeholderTextColor={colors.textFaint}
                    maxLength={6}
                    autoCapitalize="characters"
                    value={redeemCode}
                    onChangeText={setRedeemCode}
                  />
                  <Pressable
                    style={[{ height: 44, paddingHorizontal: 18, backgroundColor: '#E2231A', borderRadius: 13, alignItems: 'center', justifyContent: 'center' }, (redeemCode.length !== 6 || redeemLoading) && { opacity: 0.5 }]}
                    onPress={async () => {
                      if (redeemCode.length !== 6) return;
                      setRedeemLoading(true); setRedeemError(''); setRedeemSuccess(false);
                      try {
                        const res = await authFetch('/functions/v1/nutri-invite', { body: { action: 'redeem', code: redeemCode } });
                        if (!res) { setRedeemError('Sesión expirada'); setRedeemLoading(false); return; }
                        const data = await res.json();
                        if (res.ok && data.ok) {
                          setRedeemSuccess(true);
                          subRefresh(); // Refresh subscription state so isNutriPatient updates
                          // Alert user if they need to cancel Apple subscription manually
                          if (data.apple_needs_cancel && Platform.OS === 'ios') {
                            setTimeout(() => {
                              Alert.alert(
                                'Cancela tu suscripción Apple',
                                'Tu nutricionista cubre tu plan. Para evitar doble cobro, cancela tu suscripción en Ajustes > Apple ID > Suscripciones.',
                                [{ text: 'Entendido' }]
                              );
                            }, 500);
                          }
                          if (Platform.OS === 'web') { setTimeout(() => window.location.reload(), 1500); }
                        }
                        else { setRedeemError(data.error || 'Error al vincular'); }
                      } catch { setRedeemError('Error de conexión'); }
                      setRedeemLoading(false);
                    }}
                    disabled={redeemCode.length !== 6 || redeemLoading}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>{redeemLoading ? '...' : 'Vincular'}</Text>
                  </Pressable>
                </View>
                {redeemError ? <Text style={{ fontSize: 11, color: colors.brand, marginTop: 4, textAlign: 'center', fontFamily: 'Inter' }}>{redeemError}</Text> : null}
                {redeemSuccess ? <Text style={{ fontSize: 11, color: colors.ok, marginTop: 4, textAlign: 'center', fontFamily: 'Inter' }}>✓ Vinculado</Text> : null}
              </View>
            )}

            {/* "¿Qué te frenó?" — feedback OPCIONAL, secundario, tenue. Solo en trial terminado sin
                pago previo (lapsedVisible ya codifica el gate + el delay). Nunca compite con el CTA:
                va al pie, tipografía chica, sin color de marca. reason = enum estable en inglés; la
                UI muestra español. comment cap 280. Envía un evento a app_events (con user_id, el
                usuario no se borra). Tras enviar, confirma y recuerda que puede suscribirse. */}
            {lapsedVisible && (
              <View style={{ marginTop: 28, paddingTop: 20, borderTopWidth: 1, borderTopColor: colors.border, width: '100%' }}>
                {lapsedSent ? (
                  <Text style={{ fontSize: 13, color: colors.textMuted, textAlign: 'center', lineHeight: 20, fontFamily: 'Inter' }}>
                    Gracias. Lo tendremos en cuenta. Puedes suscribirte cuando quieras.
                  </Text>
                ) : (
                  <>
                    <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textSecondary, textAlign: 'center', fontFamily: 'Inter' }}>¿Qué te frenó?</Text>
                    <Text style={{ fontSize: 12, color: colors.textFaint, textAlign: 'center', marginTop: 4, marginBottom: 14, fontFamily: 'Inter' }}>Opcional. Nos ayuda a mejorar Crescen.</Text>
                    {([
                      { k: 'expensive', label: 'Es muy caro' },
                      { k: 'not_useful', label: 'No me resultó útil' },
                      { k: 'wearable_issues', label: 'Mi wearable no funcionaba bien' },
                      { k: 'confusing', label: 'No entendí cómo usarla' },
                      { k: 'stopped_tracking', label: 'Dejé de hacer seguimiento' },
                    ] as const).map(opt => {
                      const selected = lapsedReason === opt.k;
                      return (
                        <Pressable key={opt.k} onPress={() => setLapsedReason(selected ? null : opt.k)}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: selected ? colors.brand : colors.border, backgroundColor: selected ? 'rgba(226,35,26,0.06)' : 'transparent', marginBottom: 8 }}>
                          <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: selected ? colors.brand : colors.textFaint, alignItems: 'center', justifyContent: 'center' }}>
                            {selected && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.brand }} />}
                          </View>
                          <Text style={{ fontSize: 14, color: colors.textPrimary, fontFamily: 'Inter' }}>{opt.label}</Text>
                        </Pressable>
                      );
                    })}
                    <TextInput
                      value={lapsedComment}
                      onChangeText={(t) => setLapsedComment(t.slice(0, 280))}
                      placeholder="¿Algo más? (opcional)"
                      placeholderTextColor={colors.textFaint}
                      multiline
                      maxLength={280}
                      style={{ marginTop: 4, minHeight: 64, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10, padding: 12, color: colors.textPrimary, fontSize: 14, fontFamily: 'Inter', textAlignVertical: 'top' }}
                    />
                    <Pressable
                      disabled={!lapsedReason && lapsedComment.trim().length === 0}
                      onPress={() => {
                        const comment = lapsedComment.trim().replace(/\s+/g, ' ').slice(0, 280);
                        trackEvent('trial_lapsed_reason', 'paywall', { reason: lapsedReason ?? null, ...(comment ? { comment } : {}) });
                        setLapsedSent(true);
                      }}
                      style={{ marginTop: 12, paddingVertical: 12, borderRadius: 12, alignItems: 'center', backgroundColor: (!lapsedReason && lapsedComment.trim().length === 0) ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: colors.border }}>
                      <Text style={{ fontSize: 14, fontWeight: '600', color: (!lapsedReason && lapsedComment.trim().length === 0) ? colors.textFaint : colors.textSecondary, fontFamily: 'Inter' }}>Enviar</Text>
                    </Pressable>
                  </>
                )}
              </View>
            )}

            {/* Cerrar sesión — escape hatch para usuarios bloqueados en paywall */}
            {!isManualPreview && (
              <Pressable style={{ marginTop: 20 }} onPress={signOut}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: colors.textMuted, fontFamily: 'Inter' }}>Cerrar sesión</Text>
              </Pressable>
            )}
            </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Legal screens
  if (legalScreen !== 'none') {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            {legalScreen === 'privacy' && <PrivacyScreen onBack={() => { setLegalScreen('none'); setConfigOpen(true); }} isNutri={profile?.isNutri} />}
            {legalScreen === 'terms' && <TermsScreen onBack={() => { setLegalScreen('none'); setConfigOpen(true); }} isNutri={profile?.isNutri} />}
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // Config
  if (configOpen) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={s.safe} edges={['top']}>
            <ConfigScreen onBack={() => setConfigOpen(false)} onOpenPaywall={() => { setConfigOpen(false); setShowPaywall(true); }} healthSource={healthKit.source} healthBrand={healthKit.brand} onReconectarWhoop={() => {
              setConfigOpen(false);
              trackEvent('wearable_connect_started', 'config', { provider: healthKit.source || 'unknown' });
              // Always go to source picker — user can change wearable or reconnect
              setHealthStep('source');
            }} onDisconnectWearable={() => {
              trackEvent('wearable_disconnected', 'config', { provider: healthKit.source || 'unknown' });
              // Revoke Whoop tokens if disconnecting Whoop
              if (healthKit.source === 'whoop') whoopDisconnectFn();
              healthKit.setSource(null);
              healthKit.setBrand(null);
              // Clear activeProvider and wearableModel in DB
              if (profile) saveProfile({ ...profile, activeProvider: null, wearableModel: undefined });
              setConfigOpen(false);
            }} onOpenPrivacy={() => { setConfigOpen(false); setLegalScreen('privacy'); }} onOpenTerms={() => { setConfigOpen(false); setLegalScreen('terms'); }} />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // App principal
  return (
    <View style={s.outer}>
      <View style={s.phone}>
        <SafeAreaView style={s.safe} edges={['top']}>
          <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />

          {/* Payment processing banner — shown after returning from checkout */}
          {paymentProcessing && (
            <View style={{ backgroundColor: 'rgba(46,123,232,0.12)', borderBottomWidth: 1, borderBottomColor: 'rgba(46,123,232,0.2)', paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Text style={{ fontSize: 13, color: colors.brandBlue, fontFamily: 'Inter', flex: 1, lineHeight: 18 }}>
                Tu pago se está procesando. El plan se activará en unos minutos.
              </Text>
              <Pressable onPress={() => setPaymentProcessing(false)} hitSlop={8}>
                <Text style={{ fontSize: 14, color: colors.textMuted }}>✕</Text>
              </Pressable>
            </View>
          )}

          <View style={{ flex: 1 }}>
            {profile?.isNutri && !profile?.wearableModel ? (
              <NutriScreen onOpenConfig={() => setConfigOpen(true)} onLogout={signOut} />
            ) : (
              <>
                {activeTab === 'hoy'      && <HoyScreen onOpenRegistrar={(addFn, histFn, foods) => { registrarRef.current = { addFn, histFn, foods }; setSearchOpen(true); }} onOpenConfig={() => setConfigOpen(true)} onOpenProgreso={(section) => { setProgresoSection(section); setActiveTab('progreso'); }} onOpenPaywall={() => setShowPaywall(true)} />}
                {activeTab === 'progreso' && <ProgresoScreen onOpenConfig={() => setConfigOpen(true)} initialSection={progresoSection} onSectionViewed={() => setProgresoSection(null)} />}
                {activeTab === 'coach'    && <CoachScreen onOpenConfig={() => setConfigOpen(true)} onOpenPaywall={() => setShowPaywall(true)} />}
                {activeTab === 'nutri'    && <NutriScreen onOpenConfig={() => setConfigOpen(true)} onLogout={signOut} />}
              </>
            )}
          </View>

          {searchOpen && (
            <RegistrarSheet
              visible={searchOpen}
              onClose={() => setSearchOpen(false)}
              onAddFood={(...args) => registrarRef.current?.addFn?.(...args)}
              onAddToHistory={(...args) => registrarRef.current?.histFn?.(...args)}
              userFoodsExt={registrarRef.current?.foods ?? []}
            />
          )}
        </SafeAreaView>

        <BottomNav active={activeTab as any} onChange={(t) => {
          setActiveTab(t as Tab);
        }} showNutri={profile?.isNutri} nutriOnly={profile?.isNutri && !profile?.wearableModel} />
      </View>
    </View>
  );
}

function TabItem({ label, icon, tab, active, onPress }: {
  label: string; icon: string; tab: Tab; active: Tab; onPress: (t: Tab) => void;
}) {
  const isActive = tab === active;
  return (
    <TouchableOpacity
      style={[s.tabItem, isActive && s.tabItemActive]}
      onPress={() => onPress(tab)}
      activeOpacity={0.7}
    >
      <Text style={{ fontSize: 18 }}>{icon}</Text>
      <Text style={[s.tabLabel, isActive && s.tabLabelActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const s = StyleSheet.create({
  outer: { flex: 1, backgroundColor: colors.bgNav, alignItems: 'center' },
  phone: {
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 500 : undefined,
    flex: 1,
    backgroundColor: colors.bgNav,
  },
  safe: { flex: 1 },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: Colors.ibr,
    backgroundColor: Colors.cb,
  },
  headerTitle: { fontSize: 18, fontWeight: '700', color: Colors.t1 },
  gearBtn: {
    width: 34, height: 34, backgroundColor: Colors.ib,
    borderWidth: 1, borderColor: Colors.ibr, borderRadius: 10,
    alignItems: 'center', justifyContent: 'center',
  },
  tabBar: {
    flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center',
    height: 72, borderTopWidth: 1, borderTopColor: Colors.ibr,
    backgroundColor: Colors.cb,
    paddingBottom: Platform.OS === 'ios' ? 0 : 4,
  },
  tabItem: {
    flex: 1, alignItems: 'center', justifyContent: 'center',
    gap: 3, paddingVertical: 8, borderRadius: 12, marginHorizontal: 4,
  },
  tabItemActive: { backgroundColor: Colors.brand + '1A' },
  tabLabel: { fontSize: 10, color: Colors.t2 },
  tabLabelActive: { color: Colors.brand, fontWeight: '600' },
  // Paywall: "Recomendado" tag on the Pro+Coach card. Labels the red accent as a
  // recommendation (ours, and true) — NOT "Más popular" (false with few users) and
  // NOT a selected/current-plan state.
  recommendedBadge: {
    alignSelf: 'flex-start', fontSize: 10, fontWeight: '700', color: Colors.brand,
    fontFamily: 'JetBrains Mono', letterSpacing: 0.8, textTransform: 'uppercase',
    backgroundColor: 'rgba(226,35,26,0.10)', paddingHorizontal: 8, paddingVertical: 3,
    borderRadius: 6, overflow: 'hidden', marginBottom: 10,
  },
});

const auth = StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 22, alignItems: 'center' },
  logo: {
    width: 72, height: 72, borderRadius: 22,
    backgroundColor: Colors.brand + '20', borderWidth: 1, borderColor: Colors.brand + '40',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
  },
  logoText: { fontSize: 36, fontWeight: '700', color: Colors.brand },
  title: { fontSize: 26, fontWeight: '700', color: '#EEF1F5', marginBottom: 4 },
  sub: { fontSize: 11, color: '#565E6E', marginBottom: 36, textAlign: 'center' },

  toggle: {
    flexDirection: 'row', width: '100%',
    backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)',
    borderRadius: 14, padding: 5,
  },
  toggleOpt: { flex: 1, paddingVertical: 13, alignItems: 'center', borderRadius: 10 },
  toggleActive: { backgroundColor: '#E2231A' },
  toggleText: { fontSize: 15, color: '#8A93A2', fontWeight: '600', fontFamily: 'Inter' },
  toggleTextActive: { color: '#fff' },

  fieldWrap: { width: '100%', marginBottom: 20 },
  fieldLabel: {
    fontSize: 10, letterSpacing: 0.8, textTransform: 'uppercase',
    color: '#8A93A2', marginBottom: 9, fontFamily: 'JetBrains Mono', fontWeight: '700',
  },
  input: {
    backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)',
    borderRadius: 14, color: '#EEF1F5', fontSize: 15, padding: 16,
    width: '100%', height: 54,
  },
  error: { fontSize: 13, color: '#E2231A', marginBottom: 10, textAlign: 'center' },
  btn: {
    backgroundColor: '#E2231A', borderRadius: 15,
    padding: 16, alignItems: 'center', width: '100%', marginTop: 4,
    height: 56, justifyContent: 'center',
    shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 },
  },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },

  successBox: { alignItems: 'center', gap: 12, paddingTop: 20 },
  successIcon: { fontSize: 48 },
  successTitle: { fontSize: 22, fontWeight: '700', color: '#EEF1F5' },
  successSub: { fontSize: 14, color: '#8A93A2', textAlign: 'center', lineHeight: 22 },
  switchText: { fontSize: 14, color: '#E2231A', fontWeight: '600', marginTop: 8 },
});

export default function App() {
  // Si es un popup de callback OAuth, manejar sin renderizar la app completa
  if (Platform.OS === 'web' && isOAuthCallback()) {
    return <OAuthCallbackScreen />;
  }

  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_700Bold,
  });

  // Font loading timeout: don't block render forever
  const [fontTimedOut, setFontTimedOut] = React.useState(false);
  React.useEffect(() => {
    const timer = setTimeout(() => {
      if (!fontsLoaded) {
        setFontTimedOut(true);
        captureError('Font loading timed out — rendering with system fonts', {
          level: 'warning',
          tags: { source: 'app_init', platform: Platform.OS },
        });
      }
    }, 5000); // 5s max wait
    return () => clearTimeout(timer);
  }, [fontsLoaded]);

  // Patch @font-face rules for iOS WebKit once fonts are loaded
  React.useEffect(() => {
    if (fontsLoaded) patchFontFaceRules();
  }, [fontsLoaded]);

  // Report font errors
  React.useEffect(() => {
    if (fontError) {
      captureError(`Font loading error: ${fontError.message}`, {
        level: 'warning',
        tags: { source: 'app_init', platform: Platform.OS },
      });
    }
  }, [fontError]);

  if (!fontsLoaded && !fontTimedOut && !fontError) {
    return null; // splash screen stays visible
  }

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AuthProvider>
          <AppStorageProvider>
            <WhoopAuthProvider>
            <HealthKitProvider>
              <WearableMetricsProvider>
                <FoodLogProvider>
                <SubscriptionProvider>
                  <DayClosureProvider>
                    <AppInner />
                  </DayClosureProvider>
                </SubscriptionProvider>
                </FoodLogProvider>
              </WearableMetricsProvider>
            </HealthKitProvider>
            </WhoopAuthProvider>
          </AppStorageProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
