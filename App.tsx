import React, { useState, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  SafeAreaView, StatusBar, Platform, ActivityIndicator,
  TextInput, KeyboardAvoidingView, ScrollView, BackHandler, Linking, Pressable,
} from 'react-native';
import { useFonts, Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, Inter_800ExtraBold } from '@expo-google-fonts/inter';
import { JetBrainsMono_400Regular, JetBrainsMono_500Medium, JetBrainsMono_700Bold } from '@expo-google-fonts/jetbrains-mono';
import { Colors, Fonts } from './constants/colors';
import { SUPABASE_URL, supabase } from './src/lib/supabaseClient';
import { AuthProvider, useAuth } from './src/hooks/useAuth';
import { useAppStorage, AppStorageProvider } from './src/hooks/useAppStorage';
import { HoyScreen } from './src/screens/HoyScreen';
import { RegistrarSheet } from './src/screens/RegistrarSheet';
import { ProgresoScreen } from './src/screens/ProgresoScreen';
import { CoachScreen } from './src/screens/CoachScreen';
import { ConfigScreen } from './src/screens/ConfigScreen';
import { BottomNav } from './src/ui/BottomNav';
import { colors } from './src/theme';
import ScreenOnboarding from './src/components/ScreenOnboarding';
import { CrescenLogo } from './src/ui/CrescenLogo';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { identifyUser, trackScreen, resetAnalytics } from './src/lib/analytics';
import { SourcePickerScreen } from './src/screens/SourcePickerScreen';
import { NutriScreen } from './src/screens/NutriScreen';
import { HealthPrePermissionScreen } from './src/screens/HealthPrePermissionScreen';
import { HealthSyncingScreen } from './src/screens/HealthSyncingScreen';
import { HealthConnectedScreen } from './src/screens/HealthConnectedScreen';
import { HealthPartialScreen } from './src/screens/HealthPartialScreen';
import { HealthDeniedScreen } from './src/screens/HealthDeniedScreen';
import { DataSourceSettingsScreen } from './src/screens/DataSourceSettingsScreen';
import { PrivacyScreen } from './src/screens/PrivacyScreen';
import { TermsScreen } from './src/screens/TermsScreen';
import { useHealthKit, HealthSource } from './src/hooks/useHealthKit';
import { useWhoopAuth, WhoopAuthProvider } from './src/hooks/useWhoopAuth';
import { useSubscription } from './src/hooks/useSubscription';
import { useIAP } from './src/hooks/useIAP';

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

// ===== PANTALLA NUEVA CONTRASEÑA (Recovery) =====
function ScreenResetPassword() {
  const { updatePassword, clearRecoveryMode, signOut } = useAuth();
  const [password, setPassword]   = useState('');
  const [confirm,  setConfirm]    = useState('');
  const [loading,  setLoading]    = useState(false);
  const [error,    setError]      = useState<string | null>(null);
  const [success,  setSuccess]    = useState(false);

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
        <SafeAreaView style={s.safe}>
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
                    <TextInput
                      style={auth.input}
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Mínimo 6 caracteres"
                      placeholderTextColor={Colors.t3}
                      secureTextEntry
                      keyboardAppearance="dark"
                    />
                  </View>

                  <View style={auth.fieldWrap}>
                    <Text style={auth.fieldLabel}>CONFIRMAR CONTRASEÑA</Text>
                    <TextInput
                      style={auth.input}
                      value={confirm}
                      onChangeText={setConfirm}
                      placeholder="Repite la contraseña"
                      placeholderTextColor={Colors.t3}
                      secureTextEntry
                      keyboardAppearance="dark"
                    />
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
  const { signIn, signUp, resetPassword } = useAuth();
  const [mode,     setMode]     = useState<'login' | 'register'>('login');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState<string | null>(null);
  const [success,  setSuccess]  = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [otpCode,  setOtpCode]  = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [otpLoading, setOtpLoading] = useState(false);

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
      const err = await signUp(email.trim(), password);
      if (err) setError(err);
      else setSuccess(true);
    }
    setLoading(false);
  };

  return (
    <View style={s.outer}>
      <View style={s.phone}>
        <SafeAreaView style={s.safe}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ScrollView contentContainerStyle={auth.container} keyboardShouldPersistTaps="handled">

              {/* Logo */}
              <View style={{ marginBottom: 36 }}><CrescenLogo size={28} /></View>

              {success ? (
                <View style={auth.successBox}>
                  <Text style={auth.successIcon}>✉️</Text>
                  <Text style={auth.successTitle}>Ingresa el código</Text>
                  <Text style={auth.successSub}>
                    Enviamos un código de 6 dígitos a {email}
                  </Text>
                  <TextInput
                    style={[auth.input, { textAlign: 'center', fontSize: 24, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 8, marginTop: 20 }]}
                    value={otpCode}
                    onChangeText={(v) => {
                      const clean = v.replace(/[^0-9]/g, '').slice(0, 6);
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
                          }
                          // Success: onAuthStateChange will fire and user will be logged in
                        });
                      }
                    }}
                    placeholder="— — — — — —"
                    placeholderTextColor={Colors.t3}
                    keyboardType={Platform.OS === 'ios' ? 'number-pad' : 'numeric'}
                    textContentType="oneTimeCode"
                    autoComplete="one-time-code"
                    maxLength={6}
                    autoFocus
                    selectTextOnFocus
                  />
                  {otpLoading && <ActivityIndicator color={Colors.brand} style={{ marginTop: 12 }} />}
                  {otpError && <Text style={[auth.error, { marginTop: 12 }]}>{otpError}</Text>}
                  <TouchableOpacity onPress={async () => {
                    setOtpLoading(true);
                    await supabase.auth.resend({ type: 'signup', email: email.trim() });
                    setOtpLoading(false);
                    setResetSent(true);
                  }} style={{ marginTop: 20 }}>
                    <Text style={{ fontSize: 13, color: Colors.brand, textAlign: 'center' }}>
                      {resetSent ? '✓ Código reenviado' : '¿No llegó? Reenviar código'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => { setSuccess(false); setMode('login'); setResetSent(false); setOtpCode(''); setOtpError(null); }} style={{ marginTop: 12 }}>
                    <Text style={{ fontSize: 13, color: Colors.t2, textAlign: 'center' }}>← Volver</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>
                  {/* Toggle */}
                  <View style={auth.toggle}>
                    <TouchableOpacity
                      style={[auth.toggleOpt, mode === 'login' && auth.toggleActive]}
                      onPress={() => { setMode('login'); setError(null); }}
                    >
                      <Text style={[auth.toggleText, mode === 'login' && auth.toggleTextActive]}>Iniciar sesión</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[auth.toggleOpt, mode === 'register' && auth.toggleActive]}
                      onPress={() => { setMode('register'); setError(null); }}
                    >
                      <Text style={[auth.toggleText, mode === 'register' && auth.toggleTextActive]}>Crear cuenta</Text>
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
                    <TextInput
                      style={auth.input}
                      value={password}
                      onChangeText={setPassword}
                      placeholder="Mínimo 6 caracteres"
                      placeholderTextColor={Colors.t3}
                      secureTextEntry
                      keyboardAppearance="dark"
                    />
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
                      style={{ marginTop: 16 }}
                    >
                      <Text style={{ fontSize: 13, color: Colors.brand, textAlign: 'center' }}>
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
  const { user, loading: authLoading, recoveryMode, signOut } = useAuth();
  const { onboarded, profile, completeOnboarding } = useAppStorage();
  const [activeTab,     setActiveTab]    = useState<Tab>('hoy');
  const [configOpen,    setConfigOpen]   = useState(false);
  const [reconectando, setReconectando] = useState(false);

  // Nutri without wearable: default to Tab 4
  React.useEffect(() => {
    if (profile?.isNutri && !profile?.wearableModel && activeTab !== 'nutri') {
      setActiveTab('nutri');
    }
  }, [profile?.isNutri, profile?.wearableModel]);
  const [searchOpen,    setSearchOpen]   = useState(false);
  const [showPaywall,  setShowPaywall]  = useState(false);
  const registrarRef = React.useRef<{ addFn: any; histFn: any; foods: any[] } | null>(null);
  const [progresoSection, setProgresoSection] = useState<'calorias' | 'proteina' | null>(null);

  // Legal screens
  const [legalScreen, setLegalScreen] = useState<'none' | 'privacy' | 'terms'>('none');

  // Apple Health flow state
  type HealthFlowStep = 'none' | 'source' | 'pre-permission' | 'syncing' | 'connected' | 'partial' | 'denied' | 'settings';
  const [healthStep, setHealthStep] = useState<HealthFlowStep>('none');
  const [selectedBrand, setSelectedBrand] = useState<string>('');
  const healthKit = useHealthKit();
  const { status: appWhoopStatus, connect: whoopConnectFn } = useWhoopAuth();
  const { isActive: subIsActive, sub, checkout } = useSubscription();
  const userIAP = useIAP('user');

  // Auto-set source based on Whoop connection
  React.useEffect(() => {
    if (appWhoopStatus === 'connected' && healthKit.source !== 'whoop') {
      healthKit.setSource('whoop');
    }
  }, [appWhoopStatus]);

  // Auto-login from auth_token URL param (Android paywall → web)
  const [emailConfirmed, setEmailConfirmed] = useState(_wasEmailConfirm);
  const [linkExpired, setLinkExpired] = useState(_wasLinkExpired);
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    const params = new URLSearchParams(window.location.search);
    const authToken = params.get('auth_token');
    if (authToken) {
      window.history.replaceState(null, '', window.location.pathname);
      supabase.auth.getUser(authToken).then(({ data }) => {
        if (data?.user) {
          const sessionData = { access_token: authToken, refresh_token: '', token_type: 'bearer', expires_in: 3600, user: data.user };
          supabase.auth.setSession({ access_token: authToken, refresh_token: '' }).catch(() => {});
        }
      });
    }
  }, []);

  // Reset navegación al cambiar usuario
  React.useEffect(() => {
    setConfigOpen(false);
    setActiveTab('hoy');
  }, [user]);

  // Analytics: identify + screen tracking
  React.useEffect(() => {
    if (user) identifyUser(user.id);
    else resetAnalytics();
  }, [user]);
  React.useEffect(() => { trackScreen(activeTab); }, [activeTab]);

  // Android back button handler
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const handler = () => {
      if (searchOpen) { setSearchOpen(false); return true; }
      if (legalScreen !== 'none') { setLegalScreen('none'); return true; }
      if (healthStep !== 'none') { setHealthStep('none'); return true; }
      if (configOpen) { setConfigOpen(false); return true; }
      if (reconectando) { setReconectando(false); return true; }
      if (activeTab !== 'hoy') { setActiveTab('hoy'); return true; }
      return false;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', handler);
    return () => subscription.remove();
  }, [searchOpen, legalScreen, healthStep, configOpen, reconectando, activeTab]);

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
  if (authLoading) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <View style={[s.safe, { alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator color={Colors.brand} size="large" />
          </View>
        </View>
      </View>
    );
  }

  // Recovery mode — mostrar formulario de nueva contraseña
  if (recoveryMode) return <ScreenResetPassword />;

  // Sin sesión → Login/Registro
  if (!user) {
    return <ScreenAuth />;
  }

  // Cargando perfil desde Supabase
  if (onboarded === null) {
    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <View style={[s.safe, { alignItems: 'center', justifyContent: 'center' }]}>
            <ActivityIndicator color={Colors.brand} size="large" />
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
            <SourcePickerScreen onBack={() => { setHealthStep('none'); setConfigOpen(true); }} onSelect={async (src, label) => {
              healthKit.setSource(src);
              if (src === 'apple') {
                setSelectedBrand(label || (Platform.OS === 'android' ? 'Health Connect' : 'Apple Salud'));
                setHealthStep('pre-permission');
              } else {
                whoopConnectFn(); setHealthStep('none');
              }
            }} />
          );
        case 'pre-permission':
          return (
            <HealthPrePermissionScreen brand={selectedBrand} onAllow={async () => {
              setHealthStep('syncing');
              if (Platform.OS === 'android') {
                // Android: Health Connect permissions
                try {
                  const { initHealthConnect, requestHealthConnectPermissions } = require('./src/services/healthConnectService');
                  await initHealthConnect();
                  const granted = await requestHealthConnectPermissions();
                  setHealthStep(granted ? 'connected' : 'denied');
                } catch {
                  setHealthStep('denied');
                }
              } else {
                // iOS: HealthKit permissions
                const result = await healthKit.requestPerms();
                if (result === 'granted_all') {
                  await healthKit.startSync();
                  setHealthStep('connected');
                } else if (result === 'granted_some') {
                  await healthKit.startSync();
                  setHealthStep('partial');
                } else {
                  setHealthStep('denied');
                }
              }
            }} />
          );
        case 'syncing':
          return <HealthSyncingScreen syncProgress={healthKit.syncProgress} />;
        case 'connected':
          return <HealthConnectedScreen onContinue={() => setHealthStep('none')} />;
        case 'partial':
          return (
            <HealthPartialScreen
              perms={healthKit.perms}
              activeCount={healthKit.activeCount}
              onOpenSettings={() => healthKit.openHealthSettings()}
              onContinue={() => setHealthStep('none')}
            />
          );
        case 'denied':
          return (
            <HealthDeniedScreen
              onOpenSettings={() => healthKit.openHealthSettings()}
              onUseWhoop={() => { healthKit.setSource('whoop'); setHealthStep('none'); setReconectando(true); }}
              onRetry={async () => {
                setHealthStep('syncing');
                const result = await healthKit.requestPerms();
                if (result === 'granted_all') { await healthKit.startSync(); setHealthStep('connected'); }
                else if (result === 'granted_some') { await healthKit.startSync(); setHealthStep('partial'); }
                else setHealthStep('denied');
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
                  // Apple: re-sync HealthKit directly
                  setHealthStep('syncing');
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
          <SafeAreaView style={s.safe}>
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
          <SafeAreaView style={s.safe}>
            <ScreenOnboarding
              onComplete={(name, weight, height, age, goal, protKg, wearableModel, isNutri, specialties) => {
                const cid    = Platform.OS === 'web' ? localStorage.getItem('whoop_client_id')     ?? '' : '';
                const cs     = Platform.OS === 'web' ? localStorage.getItem('whoop_client_secret') ?? '' : '';
                const tokens = Platform.OS === 'web' ? localStorage.getItem('whoop_tokens')        ?? '' : '';
                completeOnboarding({ name, weight, height, age, goal, protKg, wearableModel }, cid, cs, tokens, isNutri, specialties);
              }}
              onSelectApple={() => setHealthStep('pre-permission')}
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
          <SafeAreaView style={s.safe}>
            <ScreenOnboarding
              reconectarMode
              onComplete={() => {
                const cid    = Platform.OS === 'web' ? localStorage.getItem('whoop_client_id')     ?? '' : '';
                const cs     = Platform.OS === 'web' ? localStorage.getItem('whoop_client_secret') ?? '' : '';
                const tokens = Platform.OS === 'web' ? localStorage.getItem('whoop_tokens')        ?? '' : '';
                // Usar el perfil existente, solo actualizar tokens Whoop
                const p = profile ?? { weight: '75', height: '175', age: '30', goal: 'deficit' as const, protKg: '2' };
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

  // Paywall — trial expirado o suscripción pausada/cancelada o manual trigger
  if ((!subIsActive || showPaywall) && onboarded) {
    // When manually triggered during active trial, show different title and allow dismiss
    const isManualPreview = showPaywall && subIsActive;
    const isPaused = !isManualPreview && sub.status === 'expired' && sub.expiresAt !== null;
    const title = isManualPreview ? 'Elige tu plan' : isPaused ? 'Tu suscripción está pausada' : 'Tu trial terminó';
    const message = isManualPreview
      ? 'Tu trial sigue activo. Revisa los planes disponibles para cuando termine.'
      : isPaused
        ? 'Hubo un problema con tu método de pago. Actualiza tu suscripción para seguir usando Crescen.'
        : Platform.OS === 'web'
          ? 'Para seguir usando Crescen, elige tu plan. Toda tu data se mantiene intacta.'
          : 'Para seguir usando Crescen, activa tu plan desde crescen.app. Toda tu data se mantiene intacta.';

    return (
      <View style={s.outer}>
        <View style={s.phone}>
          <SafeAreaView style={[s.safe, { justifyContent: 'center', alignItems: 'center', padding: 28 }]}>  
            <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />
            {isManualPreview && (
              <Pressable style={{ position: 'absolute', top: 50, right: 20, zIndex: 10, padding: 8 }} onPress={() => setShowPaywall(false)}>
                <Text style={{ fontSize: 16, color: colors.textMuted, fontFamily: 'Inter' }}>✕ Cerrar</Text>
              </Pressable>
            )}
            <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: isPaused ? 'rgba(245,165,36,0.12)' : isManualPreview ? 'rgba(62,120,214,0.12)' : 'rgba(226,35,26,0.12)', borderWidth: 1, borderColor: isPaused ? 'rgba(245,165,36,0.3)' : isManualPreview ? 'rgba(62,120,214,0.3)' : 'rgba(226,35,26,0.3)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
              <Text style={{ fontSize: 36 }}>{isPaused ? '⚠' : isManualPreview ? '📋' : '⏱'}</Text>
            </View>
            <Text style={{ fontSize: 24, fontWeight: '800', color: colors.textPrimary, textAlign: 'center', marginBottom: 10, fontFamily: 'Inter' }}>{title}</Text>
            <Text style={{ fontSize: 15, color: colors.textMuted, textAlign: 'center', lineHeight: 22, marginBottom: 28, fontFamily: 'Inter' }}>
              {message}
            </Text>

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
                {/* Plan Pro + Coach */}
                <View style={{ width: '100%', backgroundColor: 'rgba(226,35,26,0.08)', borderWidth: 1.5, borderColor: 'rgba(226,35,26,0.5)', borderRadius: 18, padding: 18 }}>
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
            ) : Platform.OS === 'ios' && userIAP.available ? (
              /* iOS: Plan cards with IAP + MercadoPago link-out */
              <>
                {/* Plan Pro */}
                <View style={{ width: '100%', backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 18, padding: 18, marginBottom: 12 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <View>
                      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Pro</Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' }}>Sin coach IA</Text>
                    </View>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>
                      {userIAP.products.find(p => p.productId === 'crescen_pro_monthly')?.localizedPrice || '$5.990'}
                      <Text style={{ fontSize: 11, color: colors.textMuted }}>/mes</Text>
                    </Text>
                  </View>
                  <Pressable
                    style={[{ height: 44, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, userIAP.products.length === 0 && { opacity: 0.5 }]}
                    onPress={() => userIAP.purchase('crescen_pro_monthly')}
                    disabled={userIAP.purchasing || userIAP.products.length === 0}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Suscribirse a Pro</Text>
                  </Pressable>
                </View>
                {/* Plan Pro + Coach */}
                <View style={{ width: '100%', backgroundColor: 'rgba(226,35,26,0.08)', borderWidth: 1.5, borderColor: 'rgba(226,35,26,0.5)', borderRadius: 18, padding: 18, marginBottom: 16 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <View>
                      <Text style={{ fontSize: 17, fontWeight: '700', color: colors.textPrimary, fontFamily: 'Inter' }}>Pro + Coach</Text>
                      <Text style={{ fontSize: 12, color: colors.textMuted, marginTop: 2, fontFamily: 'Inter' }}>Con IA integrada</Text>
                    </View>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: colors.textPrimary, fontFamily: 'JetBrains Mono' }}>
                      {userIAP.products.find(p => p.productId === 'crescen_pro_coach_monthly')?.localizedPrice || '$9.990'}
                      <Text style={{ fontSize: 11, color: colors.textMuted }}>/mes</Text>
                    </Text>
                  </View>
                  <Pressable
                    style={[{ height: 44, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.25, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } }, userIAP.products.length === 0 && { opacity: 0.5 }]}
                    onPress={() => userIAP.purchase('crescen_pro_coach_monthly')}
                    disabled={userIAP.purchasing || userIAP.products.length === 0}
                  >
                    <Text style={{ fontSize: 14, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Suscribirse a Pro + Coach</Text>
                  </Pressable>
                </View>
                {/* MercadoPago link-out alternative */}
                <Pressable
                  style={{ width: '100%', height: 48, backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}
                  onPress={async () => {
                    try {
                      const { data: { session } } = await supabase.auth.getSession();
                      const token = session?.access_token || '';
                      Linking.openURL(token ? `https://crescen.app/app?auth_token=${token}` : 'https://crescen.app/app');
                    } catch { Linking.openURL('https://crescen.app/app'); }
                  }}
                >
                  <Text style={{ fontSize: 14, fontWeight: '600', color: colors.textPrimary, fontFamily: 'Inter' }}>Pagar en el navegador</Text>
                </Pressable>
                <Text style={{ fontSize: 11, color: colors.textFaint, textAlign: 'center', lineHeight: 15, fontFamily: 'Inter' }}>
                  La suscripción se renueva automáticamente. Puedes cancelar en cualquier momento.
                </Text>
                {userIAP.error && <Text style={{ fontSize: 12, color: colors.brand, textAlign: 'center', marginTop: 8 }}>{userIAP.error}</Text>}
              </>
            ) : (
              /* Android: solo link a web (Google Play policy) */
              <TouchableOpacity
                style={{ width: '100%', height: 54, backgroundColor: '#E2231A', borderRadius: 16, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 }}
                onPress={async () => {
                  try {
                    const { data: { session } } = await supabase.auth.getSession();
                    const token = session?.access_token || '';
                    if (token) {
                      Linking.openURL(`https://crescen.app/app?auth_token=${token}`);
                    } else {
                      Linking.openURL('https://crescen.app/app');
                    }
                  } catch {
                    Linking.openURL('https://crescen.app/app');
                  }
                }}
                activeOpacity={0.85}
              >
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#fff', fontFamily: 'Inter' }}>Activar en crescen.app</Text>
              </TouchableOpacity>
            )}

            {/* Cerrar sesión — escape hatch para usuarios bloqueados en paywall */}
            {!isManualPreview && (
              <Pressable style={{ marginTop: 20 }} onPress={signOut}>
                <Text style={{ fontSize: 14, fontWeight: '500', color: colors.textMuted, fontFamily: 'Inter' }}>Cerrar sesión</Text>
              </Pressable>
            )}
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
          <SafeAreaView style={s.safe}>
            {legalScreen === 'privacy' && <PrivacyScreen onBack={() => { setLegalScreen('none'); setConfigOpen(true); }} />}
            {legalScreen === 'terms' && <TermsScreen onBack={() => { setLegalScreen('none'); setConfigOpen(true); }} />}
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
          <SafeAreaView style={s.safe}>
            <ConfigScreen onBack={() => setConfigOpen(false)} onReconectarWhoop={() => {
              setConfigOpen(false);
              // If already connected, just refresh data directly
              if (healthKit.source === 'apple') {
                // Re-sync Apple Health: go to syncing screen briefly
                setHealthStep('syncing');
                healthKit.startSync().then(() => setHealthStep('connected'));
              } else if (appWhoopStatus === 'connected') {
                // Whoop already connected — just trigger a data refresh without re-auth
                setHealthStep('none');
              } else {
                // Not connected → SourcePicker
                setHealthStep('source');
              }
            }} onDisconnectWearable={() => { healthKit.setSource(null); setConfigOpen(false); }} onOpenPrivacy={() => { setConfigOpen(false); setLegalScreen('privacy'); }} onOpenTerms={() => { setConfigOpen(false); setLegalScreen('terms'); }} />
          </SafeAreaView>
        </View>
      </View>
    );
  }

  // App principal
  return (
    <View style={s.outer}>
      <View style={s.phone}>
        <SafeAreaView style={s.safe}>
          <StatusBar barStyle="light-content" backgroundColor={colors.bgScreen} />

          <View style={{ flex: 1 }}>
            {profile?.isNutri && !profile?.wearableModel ? (
              <NutriScreen onOpenConfig={() => setConfigOpen(true)} onLogout={signOut} />
            ) : (
              <>
                {activeTab === 'hoy'      && <HoyScreen onOpenRegistrar={(addFn, histFn, foods) => { registrarRef.current = { addFn, histFn, foods }; setSearchOpen(true); }} onOpenConfig={() => setConfigOpen(true)} onOpenProgreso={(section) => { setProgresoSection(section); setActiveTab('progreso'); }} onOpenPaywall={() => setShowPaywall(true)} />}
                {activeTab === 'progreso' && <ProgresoScreen onOpenConfig={() => setConfigOpen(true)} initialSection={progresoSection} onSectionViewed={() => setProgresoSection(null)} />}
                {activeTab === 'coach'    && <CoachScreen onOpenConfig={() => setConfigOpen(true)} />}
                {activeTab === 'nutri'    && <NutriScreen onOpenConfig={() => setConfigOpen(true)} onLogout={signOut} />}
              </>
            )}
          </View>

          <BottomNav active={activeTab as any} onChange={(t) => {
            setActiveTab(t as Tab);
          }} showNutri={profile?.isNutri} nutriOnly={profile?.isNutri && !profile?.wearableModel} />

          <RegistrarSheet
            visible={searchOpen}
            onClose={() => setSearchOpen(false)}
            onAddFood={(...args) => registrarRef.current?.addFn?.(...args)}
            onAddToHistory={(...args) => registrarRef.current?.histFn?.(...args)}
            userFoodsExt={registrarRef.current?.foods ?? []}
          />
        </SafeAreaView>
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
});

const auth = StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 22, paddingTop: 64, paddingBottom: 40, alignItems: 'center' },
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
    borderRadius: 14, padding: 5, marginBottom: 28,
  },
  toggleOpt: { flex: 1, paddingVertical: 13, alignItems: 'center', borderRadius: 10 },
  toggleActive: { backgroundColor: '#E2231A' },
  toggleText: { fontSize: 15, color: '#8A93A2' },
  toggleTextActive: { color: '#fff', fontWeight: '700' },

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

// ===== ERROR BOUNDARY (catch native crashes and display on screen) =====
class ErrorBoundary extends React.Component<{ children: React.ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <View style={{ flex: 1, backgroundColor: '#0A0C10', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Text style={{ fontSize: 20, fontWeight: '700', color: '#E2231A', marginBottom: 12 }}>Crescen crasheó</Text>
          <Text style={{ fontSize: 13, color: '#A8B0BD', textAlign: 'center', marginBottom: 16 }}>{this.state.error.message}</Text>
          <ScrollView style={{ maxHeight: 300, width: '100%' }}><Text style={{ fontSize: 10, color: '#565E6E', fontFamily: 'monospace' }}>{this.state.error.stack}</Text></ScrollView>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  // Si es un popup de callback OAuth, manejar sin renderizar la app completa
  if (Platform.OS === 'web' && isOAuthCallback()) {
    return <OAuthCallbackScreen />;
  }

  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
    JetBrainsMono_700Bold,
  });

  // Patch @font-face rules for iOS WebKit once fonts are loaded
  React.useEffect(() => {
    if (fontsLoaded) patchFontFaceRules();
  }, [fontsLoaded]);

  if (!fontsLoaded) {
    return (
      <View style={{ flex: 1, backgroundColor: Colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={Colors.brand} size="large" />
      </View>
    );
  }

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AuthProvider>
          <AppStorageProvider>
            <WhoopAuthProvider>
              <AppInner />
            </WhoopAuthProvider>
          </AppStorageProvider>
        </AuthProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
