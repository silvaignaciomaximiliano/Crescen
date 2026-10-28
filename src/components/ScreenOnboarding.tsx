import React, { useState, useEffect } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet,
  TextInput, Platform, ActivityIndicator, Alert, KeyboardAvoidingView,
  NativeSyntheticEvent, NativeScrollEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path, Polyline, Polygon, G } from 'react-native-svg';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { CrescenLogo } from '../ui/CrescenLogo';
import { SourcePickerScreen } from '../screens/SourcePickerScreen';
import { authFetch } from '../lib/authFetch';
import { trackEvent } from '../lib/analytics';
import { NUTRI_ROLE_ENABLED, NUTRI_LINK_ENABLED } from '../config/featureFlags';

type Step = 'role' | 'welcome' | 'concept' | 'wearable' | 'whoop-connected' | 'profile' | 'nutri-name' | 'success' | 'link';
type Goal = 'deficit' | 'manten' | 'super';

interface Props {
  onComplete: (name: string, weight: string, height: string, age: string, goal: Goal, protGoal: string, wearableModel?: string, isNutri?: boolean, specialties?: string[]) => void;
  reconectarMode?: boolean;
  onCancel?: () => void;
  onSelectApple?: (name: string, weight: string, height: string, age: string, goal: Goal, protGoal: string, isNutri?: boolean, specialties?: string[], brand?: string) => void;
  onSignOut?: () => void;
  onLinked?: () => void;
  initialStep?: Step;
  initialIsNutri?: boolean;
  /** Wearable brand from pendingOnboarding — survives health flow unmount/remount */
  initialWearableModel?: string;
  /** Pre-fill name from OAuth user_metadata (Google full_name, Apple first login) */
  initialName?: string;
}

export default function ScreenOnboarding({ onComplete, reconectarMode, onCancel, onSelectApple, onSignOut, onLinked, initialStep, initialIsNutri, initialWearableModel, initialName }: Props) {
  const insets = useSafeAreaInsets();
  // Entry step. Con NUTRI_ROLE_ENABLED apagado no hay paso 'role' → el deportista es el único
  // flujo. Su bienvenida (3 tarjetas) ahora es la LÁMINA 1 del carrusel 'concept' (fusión,
  // commit 15fc870), así que la entrada debe ser 'concept', NO 'welcome': arrancar en 'welcome'
  // mostraba las tarjetas en su pantalla propia y OTRA VEZ como lámina 1 del carrusel (se veían
  // dos veces). El paso 'welcome' suelto queda solo para el nutri (vía 'role', con el flag
  // encendido), que conserva sus tarjetas propias (b2).
  const initialStepResolved: Step = reconectarMode
    ? 'wearable'
    : initialStep
      ? initialStep
      : NUTRI_ROLE_ENABLED ? 'role' : 'concept';
  const [step, setStep] = useState<Step>(initialStepResolved);
  const { status: whoopStatus, connect: whoopConnect, disconnect: whoopDisconnect } = useWhoopAuth();
  const connected = whoopStatus === 'connected';
  const connecting = whoopStatus === 'loading';
  const [connectingId, setConnectingId] = useState<string | null>(null);

  // Helper: render back button + sign out link
  const NavHeader = ({ onBack }: { onBack?: () => void }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 4 }}>
      {onBack ? (
        <Pressable onPress={onBack} style={{ padding: 8 }} hitSlop={12}>
          <Text style={{ fontSize: 22, color: '#8A93A2', lineHeight: 22 }}>‹</Text>
        </Pressable>
      ) : <View style={{ width: 40 }} />}
      {onSignOut && (
        <Pressable onPress={onSignOut} hitSlop={12}>
          <Text style={{ fontSize: 12, color: '#565E6E', fontFamily: 'Inter' }}>Cerrar sesión</Text>
        </Pressable>
      )}
    </View>
  );
  const [wearableModel, setWearableModel] = useState(initialWearableModel || '');
  // Concept carousel: index of the active slide (0–5). CTA shows only on the last one.
  const [conceptSlide, setConceptSlide] = useState(0);
  // Measured size of the carousel area (onLayout). We measure BOTH width and height from the
  // container, NOT useWindowDimensions: on web the app is capped at maxWidth 500 (s.phone), so
  // the window width (e.g. 1440) ≠ the real container width → paging/snap would be miscalibrated.
  // height:'100%' on slide wrappers also collapsed to 0 inside the horizontal ScrollView on web.
  // 0 until measured; slides render once we have real dimensions.
  const [conceptSize, setConceptSize] = useState({ w: 0, h: 0 });
  const conceptScrollRef = React.useRef<ScrollView>(null);

  React.useEffect(() => { if (reconectarMode) whoopDisconnect(); }, [reconectarMode]);
  // Clear stale tokens from previous user (SecureStore persists across logouts)
  React.useEffect(() => {
    if (!reconectarMode) whoopDisconnect();
  }, []);
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (initialStep) return; // Don't override if coming back from health flow
    if (localStorage.getItem('whoop_tokens')) setStep('wearable');
  }, []);

  // Track reaching the concept carousel and reset it to the first slide on (re)entry.
  const [userName, setUserName] = useState(initialName || '');
  const [weight, setWeight] = useState('');
  const [height, setHeight] = useState('');
  const [age, setAge] = useState('');
  const [goal, setGoal] = useState<Goal>('deficit');
  const [isNutri, setIsNutri] = useState(initialIsNutri || false);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [linkCode, setLinkCode] = useState('');

  React.useEffect(() => {
    if (step === 'concept') {
      setConceptSlide(0);
      // Sin huecos: deportista role(1)→concept(2) (welcome se fusionó); nutri role(1)→welcome(2)→
      // concept(3). El step_number refleja la posición real según el rol.
      trackEvent('onboarding_step', 'onboarding', { step: 'concept', step_number: isNutri ? 3 : 2 });
    }
  }, [step, isNutri]);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [linkSuccess, setLinkSuccess] = useState(false);
  // Protein goal auto-calculated from weight (2.0 g/kg standard)
  const protGoal = weight ? String(Math.round(parseFloat(weight) * 2)) : '150';
  const suggestedProt = weight ? Math.round(parseFloat(weight) * 2) : null;

  const finish = () => {
    const errs: string[] = [];
    if (!userName.trim() || userName.trim().length < 2) errs.push('name');
    if (!weight.trim()) errs.push('weight');
    if (!height.trim()) errs.push('height');
    if (!age.trim()) errs.push('age');
    if (isNutri && specialties.length === 0) errs.push('specialties');
    setErrors(errs);
    if (errs.length) return;
    trackEvent('onboarding_step', 'onboarding', { step: 'profile', step_number: 4 });
    setStep('success');
  };

  // ===== STEP ROLE: Selección de rol =====
  if (step === 'role') return (
    <View style={s.screen}>
      <NavHeader />
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 16 }]} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', paddingBottom: 36 }}>
          <CrescenLogo size={26} />
        </View>
        <Text style={[s.title, { textAlign: 'center' }]}>¿Cómo usarás Crescen?</Text>
        <Text style={[s.sub, { textAlign: 'center' }]}>Selecciona tu rol para personalizar la experiencia.</Text>

        <Pressable
          style={[s.deviceRow, !isNutri && { borderColor: '#E2231A' }]}
          onPress={() => setIsNutri(false)}
        >
          <View style={s.deviceIcon}>
            <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M13 2L3 14h9l-1 8 10-12h-9l1-8" fill="none" stroke={!isNutri ? '#E2231A' : '#A8B0BD'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.deviceName}>Mi balance</Text>
            <Text style={s.deviceStatus}>Controla tu nutrición y recuperación</Text>
          </View>
          {!isNutri && <View style={s.radio}><View style={s.radioDot} /></View>}
        </Pressable>

        <Pressable
          style={[s.deviceRow, isNutri && { borderColor: '#E2231A' }]}
          onPress={() => setIsNutri(true)}
        >
          <View style={s.deviceIcon}>
            <Svg width={20} height={20} viewBox="0 0 24 24"><Path d="M12 2a5 5 0 015 5v2a5 5 0 01-10 0V7a5 5 0 015-5zM5 20c0-3.5 3-6 7-6s7 2.5 7 6" fill="none" stroke={isNutri ? '#E2231A' : '#A8B0BD'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={s.deviceName}>Nutricionista</Text>
            <Text style={s.deviceStatus}>Gestiona pacientes y sus objetivos</Text>
          </View>
          {isNutri && <View style={s.radio}><View style={s.radioDot} /></View>}
        </Pressable>
      </ScrollView>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={s.cta} onPress={() => {
          trackEvent('onboarding_started', 'onboarding');
          trackEvent('onboarding_step', 'onboarding', { step: 'role', step_number: 1 });
          // Deportista: 'welcome' se fusionó como lámina 1 del carrusel → va directo a 'concept'.
          // Nutri: conserva su paso 'welcome' propio (b2).
          setStep(isNutri ? 'welcome' : 'concept');
        }}>
          <Text style={s.ctaTxt}>Continuar</Text>
        </Pressable>
      </View>
    </View>
  );

  // ===== STEP WELCOME: Bienvenida adaptada al rol =====
  if (step === 'welcome') return (
    <View style={s.screen}>
      <NavHeader onBack={NUTRI_ROLE_ENABLED ? () => setStep('role') : undefined} />
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', paddingTop: 60, paddingBottom: 44 }}>
          <CrescenLogo size={30} />
        </View>
        {(isNutri ? [
          { title: 'Tus pacientes', sub: 'Invita, gestiona objetivos y haz seguimiento', color: '#5B92E8', bg: 'rgba(62,120,214,.12)', bd: 'rgba(62,120,214,.3)', icon: 'M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M12 3a4 4 0 100 8 4 4 0 000-8M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75' },
          { title: 'Su nutrición', sub: 'Ve el registro de comidas en tiempo real', color: '#3FCB7F', bg: 'rgba(47,191,113,.12)', bd: 'rgba(47,191,113,.3)', icon: 'M12 3v18M8 7l4-4 4 4M8 21h8' },
          { title: 'Adherencia', sub: 'Monitorea el cumplimiento calórico y de macros', color: '#F26057', bg: 'rgba(226,35,26,.1)', bd: 'rgba(226,35,26,.3)', icon: 'M22 11.08V12a10 10 0 11-5.93-9.14M22 4L12 14.01l-3-3' },
        ] : [
          { title: 'Tu gasto', sub: 'Calorías quemadas en tiempo real, desde tu wearable', color: '#5B92E8', bg: 'rgba(62,120,214,.12)', bd: 'rgba(62,120,214,.3)', icon: 'M4 14l4-6 4 4 6-8' },
          { title: 'Tu nutrición', sub: 'Registra lo que comes, simple y sin ruido', color: '#3FCB7F', bg: 'rgba(47,191,113,.12)', bd: 'rgba(47,191,113,.3)', icon: 'M12 3v18M8 7l4-4 4 4M8 21h8' },
          { title: 'Tu balance', sub: 'Cierra el círculo calórico y proteico cada día', color: '#F26057', bg: 'rgba(226,35,26,.1)', bd: 'rgba(226,35,26,.3)', icon: 'M3 12h18M12 3v18M7 7l5 5-5 5' },
        ]).map((f, i) => (
          <View key={i} style={s.featureCard}>
            <View style={[s.featureIcon, { backgroundColor: f.bg, borderColor: f.bd }]}>
              <Svg width={22} height={22} viewBox="0 0 24 24"><Path d={f.icon} fill="none" stroke={f.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.featureTitle}>{f.title}</Text>
              <Text style={s.featureSub}>{f.sub}</Text>
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={s.cta} onPress={() => { trackEvent('onboarding_step', 'onboarding', { step: 'welcome', step_number: 2 }); setStep('concept'); }}><Text style={s.ctaTxt}>Comenzar →</Text></Pressable>
      </View>
    </View>
  );

  // ===== STEP CONCEPT: Carrusel explicativo — por qué el objetivo cambia cada día =====
  if (step === 'concept') {
    const goToWearable = () => setStep('wearable');
    const onComplete = () => { trackEvent('onboarding_carousel_complete', 'onboarding'); goToWearable(); };
    const onScrollEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const i = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, conceptSize.w));
      if (i !== conceptSlide) setConceptSlide(i);
    };
    // Tappable dots: on desktop web, dragging horizontally with a mouse isn't natural, so the
    // dots double as navigation. Works the same on touch. Scrolls to the slide and updates state.
    const goToSlide = (i: number) => {
      conceptScrollRef.current?.scrollTo({ x: i * conceptSize.w, animated: true });
      setConceptSlide(i);
    };
    // Six static slides (4 sobre el porqué del balance + 2 sobre lo rápido que es registrar).
    // Each slide's CONTENT is what varies; the vertical ScrollView + maxWidth
    // wrapper is applied once below (SlideFrame) so content centers, caps its width on wide
    // screens (tablet), and scrolls instead of clipping if it's taller than the measured area.
    // Lámina de bienvenida (SOLO deportista): las tres tarjetas que antes eran el paso 'welcome'
    // propio. Se fusionó para no tener dos pantallas de explicación seguidas antes de que el
    // usuario toque nada. El nutri NO la ve acá — conserva su paso 'welcome' con sus propias
    // tarjetas (b2: no mezclar dos cambios; ver session_log sobre que el nutri igual ve el
    // carrusel de balance, incoherencia a resolver aparte). Lectura de CONJUNTO: las tres juntas,
    // no una por lámina. Logo arriba (portada). Sin rótulo de sección (no es parte del argumento).
    const welcomeSlide = (
      <View style={cs.welcomeInner}>
        <View style={{ alignItems: 'center', marginBottom: 20 }}>
          <CrescenLogo size={30} />
        </View>
        {[
          { title: 'Tu gasto', sub: 'Calorías quemadas en tiempo real, desde tu wearable', color: '#5B92E8', bg: 'rgba(62,120,214,.12)', bd: 'rgba(62,120,214,.3)', icon: 'M4 14l4-6 4 4 6-8' },
          { title: 'Tu nutrición', sub: 'Registra lo que comes, simple y sin ruido', color: '#3FCB7F', bg: 'rgba(47,191,113,.12)', bd: 'rgba(47,191,113,.3)', icon: 'M12 3v18M8 7l4-4 4 4M8 21h8' },
          { title: 'Tu balance', sub: 'Cierra el círculo calórico y proteico cada día', color: '#F26057', bg: 'rgba(226,35,26,.1)', bd: 'rgba(226,35,26,.3)', icon: 'M3 12h18M12 3v18M7 7l5 5-5 5' },
        ].map((f, i) => (
          <View key={i} style={s.featureCard}>
            <View style={[s.featureIcon, { backgroundColor: f.bg, borderColor: f.bd }]}>
              <Svg width={22} height={22} viewBox="0 0 24 24"><Path d={f.icon} fill="none" stroke={f.color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.featureTitle}>{f.title}</Text>
              <Text style={s.featureSub}>{f.sub}</Text>
            </View>
          </View>
        ))}
      </View>
    );

    const slides = [
      // Lámina de bienvenida — solo deportista (ver welcomeSlide). Sin rótulo (portada).
      ...(isNutri ? [] : [welcomeSlide]),
      // 1 · El dato — número y unidad separados (como la lámina 2), para que no roce el borde en SE.
      (
        <>
          <Text style={cs.bigNum}>1.200</Text>
          <Text style={cs.bigUnit}>kcal</Text>
          <Text style={cs.slideBody}>de diferencia entre un día de carga y uno de descanso.</Text>
        </>
      ),
      // 2 · El contraste
      (
        <>
          <View style={cs.contrastRow}>
            <View style={cs.contrastCol}>
              <Text style={cs.contrastLabel} numberOfLines={1}>CARGA</Text>
              <Text style={cs.contrastNum} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>2.800</Text>
              <Text style={cs.contrastUnit} numberOfLines={1}>kcal</Text>
            </View>
            <View style={cs.contrastCol}>
              <Text style={cs.contrastLabel} numberOfLines={1}>DESCANSO</Text>
              <Text style={cs.contrastNum} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>1.600</Text>
              <Text style={cs.contrastUnit} numberOfLines={1}>kcal</Text>
            </View>
          </View>
          <Text style={cs.slideTitle}>Tu gasto cambia cada día.</Text>
        </>
      ),
      // 3 · La consecuencia
      (
        <Text style={cs.slideTitle}>Comer lo mismo todos los días cuando tus días no son iguales no tiene sentido.</Text>
      ),
      // 4 · La respuesta
      (
        <>
          <Text style={cs.slideTitle}>Balance real, no estimado.</Text>
          <Text style={cs.slideBody}>Crescen cruza el gasto real de tu wearable con lo que comes.</Text>
        </>
      ),
      // 5 · Qué tan rápido es registrar (caso general). Número medido, no cambia.
      (
        <>
          <Text style={cs.bigNum}>3 toques</Text>
          <Text style={cs.slideBody}>para registrar un alimento: búscalo, escanéalo o descríbelo con IA.</Text>
        </>
      ),
      // 6 · El atajo para lo que repites (después del caso general, a propósito: los 2 toques
      // requieren haber guardado el alimento antes). Estrella = el mismo ícono de favoritos de
      // la app (Polygon + ámbar #E5A23B de RegistrarSheet) para que el usuario lo reconozca.
      (
        <>
          <Svg width={34} height={34} viewBox="0 0 24 24" style={{ marginBottom: 4 }}>
            <Polygon points="12,2 15,9 22,9.5 17,14 18.5,21 12,17.5 5.5,21 7,14 2,9.5 9,9" fill="#E5A23B" stroke="#E5A23B" strokeWidth={2} strokeLinejoin="round" />
          </Svg>
          <Text style={cs.bigNum}>2 toques</Text>
          <Text style={cs.slideBody}>para lo que repites: guarda un alimento o una comida entera con la estrella y queda en "lo de siempre".</Text>
          <Text style={cs.slideCaption}>Por ejemplo, tu desayuno: huevos, pan y leche.</Text>
        </>
      ),
    ];
    return (
      <View style={s.screen}>
        {/* No skip: the only way forward is the CTA on the last slide. Small top spacer to
            match the breathing room the other steps get from their NavHeader (the screen is
            already inside a SafeAreaView edges={['top']} at the App level). */}
        <View style={{ height: 20 }} />
        {/* Measuring container: height:'100%' collapsed to 0 inside the horizontal ScrollView on
            web, so we measure the available area here and pass an explicit pixel height to each
            slide wrapper. flex:1 makes this View take the space between the spacer and the dots. */}
        <View style={{ flex: 1 }} onLayout={(e) => {
          const { width: w, height: h } = e.nativeEvent.layout;
          const rw = Math.round(w), rh = Math.round(h);
          if (rw > 0 && rh > 0 && (rw !== conceptSize.w || rh !== conceptSize.h)) setConceptSize({ w: rw, h: rh });
        }}>
          {conceptSize.w > 0 && conceptSize.h > 0 && (
            <ScrollView
              ref={conceptScrollRef}
              horizontal
              pagingEnabled
              snapToInterval={conceptSize.w}
              decelerationRate="fast"
              disableIntervalMomentum
              showsHorizontalScrollIndicator={false}
              scrollEventThrottle={16}
              onMomentumScrollEnd={onScrollEnd}
            >
              {slides.map((node, i) => (
                // Each slide = horizontal page (fixed width/height from measure) containing a
                // VERTICAL ScrollView that centers the content and scrolls only if it's taller
                // than the page (prevents clipping on short screens like the SE). The inner
                // vertical scroll doesn't fight the horizontal swipe: axes are perpendicular and,
                // when content fits (the normal case), it has no overflow to capture the drag.
                <View key={i} style={{ width: conceptSize.w, height: conceptSize.h }}>
                  <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={cs.slideScrollContent}
                  >
                    <View style={cs.slideInner}>{node}</View>
                  </ScrollView>
                  {/* Section label (top-right overlay). The welcome slide (índice 0 cuando no es
                      nutri) es la PORTADA → sin rótulo. Las 4 de balance llevan "TU BALANCE", las 2
                      de registro "TU REGISTRO". Con la bienvenida insertada los índices se corren,
                      así que se calcula relativo a welcomeOffset (1 si hay bienvenida, 0 si no).
                      Absolute → no empuja el contenido centrado; tono tenue, no compite. */}
                  {(() => {
                    const welcomeOffset = isNutri ? 0 : 1;
                    if (!isNutri && i === 0) return null; // portada: sin rótulo
                    const rel = i - welcomeOffset; // 0-3 = balance, 4-5 = registro
                    return <Text style={cs.sectionBadge}>{rel < 4 ? 'TU BALANCE' : 'TU REGISTRO'}</Text>;
                  })()}
                </View>
              ))}
            </ScrollView>
          )}
        </View>
        {/* Dots — same tokens as the profile stepper (gray inactive, red active). Tappable so
            desktop web users can navigate without dragging (touch still works via swipe). */}
        <View style={cs.dotsRow}>
          {slides.map((_, i) => (
            <Pressable key={i} onPress={() => goToSlide(i)} hitSlop={10}>
              <View style={i === conceptSlide ? cs.dotActive : cs.dotInactive} />
            </Pressable>
          ))}
        </View>
        <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
          {conceptSlide === slides.length - 1 ? (
            <Pressable style={s.cta} onPress={onComplete}><Text style={s.ctaTxt}>Continuar →</Text></Pressable>
          ) : (
            // Keep the footer height stable across slides so the layout doesn't jump.
            <View style={{ height: 52 }} />
          )}
        </View>
      </View>
    );
  }

  // ===== STEP WEARABLE =====
  // ===== STEP WEARABLE — uses SourcePickerScreen for consistency =====
  if (step === 'wearable') {
    // Sin wearable → modo objetivo. 2d: el antiguo footer "Continuar sin wearable" quedaba
    // DUPLICADO con la nueva fila "Sin wearable" del selector (misma acción). Recomendación
    // aplicada: se QUITA el footer; el selector ofrece ahora "Sin wearable" (directo) y
    // "Huawei, Xiaomi u otro" (con aviso), ambas vía onUseTarget. Avanzar al perfil deja source
    // null → onComplete setea trackingMode='target' (lógica existente del modo objetivo).
    const goTargetMode = () => {
      trackEvent('onboarding_step', 'onboarding', { step: 'wearable_skipped', step_number: 3 });
      if (isNutri) { setStep('nutri-name'); }
      else { setStep('profile'); }
    };

    return (
      <SourcePickerScreen
        activeSource={null}
        activeBrand={null}
        onBack={reconectarMode ? onCancel : () => setStep('concept')}
        onUseTarget={goTargetMode}
        onSelect={(source, label) => {
          trackEvent('wearable_connect_started', 'onboarding', { provider: source });
          if (source === 'whoop') {
            setConnectingId('whoop');
            whoopConnect();
          } else if ((source === 'apple' || source === 'health_connect') && onSelectApple) {
            setConnectingId(source);
            const brandLabel = label || (source === 'health_connect' ? 'Health Connect' : 'Apple Watch');
            setWearableModel(brandLabel);
            onSelectApple(userName, weight, height, age, goal, protGoal || String(suggestedProt || 150), isNutri, specialties.length ? specialties : undefined, brandLabel);
          }
        }}
        onWhoopConnected={() => {
          trackEvent('wearable_connect_completed', 'onboarding', { provider: 'whoop' });
          trackEvent('onboarding_step', 'onboarding', { step: 'wearable', step_number: 3 });
          // Set the local model so the "¡Todo listo!" summary reads "Whoop" (it renders
          // from wearableModel). Whoop connects via OAuth and previously never set this,
          // so the summary showed "No conectado" even with a working connection.
          setWearableModel('Whoop');
          // Reconnect goes to 'success', which ALREADY shows the "✓ Conectado · los datos
          // pueden tardar" confirmation — a 'whoop-connected' step there would duplicate it.
          // Onboarding (normal + nutri) goes to a brief confirmation step before 'profile',
          // so the user sees "Whoop conectado" instead of jumping straight to data entry.
          if (reconectarMode) { setStep('success'); }
          else { setStep('whoop-connected'); }
        }}
      />
    );
  }

  // ===== STEP NUTRI-NAME: Nombre + Especialidades =====
  if (step === 'nutri-name') return (
    <View style={s.screen}>
      <NavHeader onBack={() => setStep('wearable')} />
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 10 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={s.stepper}>
          <View style={s.stepDot} /><View style={s.stepDot} /><View style={s.stepPill} />
        </View>
        <Text style={[s.title, { marginTop: 26 }]}>Tu perfil profesional</Text>
        <Text style={s.sub}>Esta información se mostrará a tus pacientes.</Text>
        <Text style={s.label}>NOMBRE</Text>
        <TextInput style={[s.input, errors.includes('name') && s.inputErr]} value={userName} onChangeText={setUserName} placeholder="Tu nombre completo" placeholderTextColor="#565E6E" />

        <Text style={[s.label, { marginTop: 20 }]}>ESPECIALIDADES</Text>
        <Text style={{ fontSize: 12, color: '#8A93A2', marginBottom: 12 }}>Selecciona una o más</Text>
        {[
          'Nutrición General e Integral',
          'Nutrición Deportiva',
          'Nutrición Familiar y Ciclo Vital',
          'Nutrición Clínica y Alta Complejidad',
        ].map(spec => {
          const selected = specialties.includes(spec);
          return (
            <Pressable
              key={spec}
              style={[s.deviceRow, { marginBottom: 8, paddingVertical: 14 }, selected && { borderColor: '#E2231A' }]}
              onPress={() => {
                setSpecialties(prev => selected ? prev.filter(s => s !== spec) : [...prev, spec]);
                setErrors(prev => prev.filter(e => e !== 'specialties'));
              }}
            >
              <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: selected ? '#E2231A' : '#565E6E', alignItems: 'center', justifyContent: 'center', marginRight: 4 }}>
                {selected && <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: '#E2231A' }} />}
              </View>
              <Text style={{ flex: 1, fontSize: 14, color: '#EEF1F5', fontFamily: 'Inter' }}>{spec}</Text>
            </Pressable>
          );
        })}
        {errors.includes('specialties') && <Text style={{ fontSize: 12, color: '#E2231A', marginTop: 4 }}>Selecciona al menos una especialidad</Text>}
      </ScrollView>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={s.cta} onPress={() => {
          const errs: string[] = [];
          if (!userName.trim() || userName.trim().length < 2) errs.push('name');
          if (specialties.length === 0) errs.push('specialties');
          setErrors(errs);
          if (errs.length) return;
          setStep('success');
        }}><Text style={s.ctaTxt}>Continuar →</Text></Pressable>
      </View>
    </View>
  );

  // ===== STEP PROFILE: Datos personales (deportista o nutri con wearable) =====
  if (step === 'profile') return (
    <View style={s.screen}>
      <NavHeader onBack={() => setStep('wearable')} />
      {/* KAV wraps the scroll + CTA so the focused field (EDAD and below) rises above
          the keyboard. iOS 'padding' (pads the scroll by the keyboard height → the CTA
          rises), Android='height'. Same pattern as NutriPatientDetail. NavHeader stays
          outside (top, never covered). */}
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 10 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {/* Stepper */}
        <View style={s.stepper}>
          <View style={s.stepDot} /><View style={s.stepDot} /><View style={s.stepPill} />
        </View>
        <Text style={[s.title, { marginTop: 26 }]}>Personaliza tu experiencia</Text>
        <Text style={s.sub}>Usamos estos datos solo para calcular tus objetivos. Se guardan en tu dispositivo.</Text>
        {/* Fields */}
        <Text style={s.label}>NOMBRE</Text>
        <TextInput style={[s.input, errors.includes('name') && s.inputErr]} value={userName} onChangeText={setUserName} placeholder="¿Cómo te llamas?" placeholderTextColor="#565E6E" />

        {/* Especialidades para nutri con wearable */}
        {isNutri && (
          <>
            <Text style={[s.label, { marginTop: 20 }]}>ESPECIALIDADES</Text>
            <Text style={{ fontSize: 12, color: '#8A93A2', marginBottom: 12 }}>Selecciona una o más</Text>
            {[
              'Nutrición General e Integral',
              'Nutrición Deportiva',
              'Nutrición Familiar y Ciclo Vital',
              'Nutrición Clínica y Alta Complejidad',
            ].map(spec => {
              const selected = specialties.includes(spec);
              return (
                <Pressable
                  key={spec}
                  style={[s.deviceRow, { marginBottom: 8, paddingVertical: 14 }, selected && { borderColor: '#E2231A' }]}
                  onPress={() => {
                    setSpecialties(prev => selected ? prev.filter(sp => sp !== spec) : [...prev, spec]);
                    setErrors(prev => prev.filter(e => e !== 'specialties'));
                  }}
                >
                  <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: selected ? '#E2231A' : '#565E6E', alignItems: 'center', justifyContent: 'center', marginRight: 4 }}>
                    {selected && <View style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: '#E2231A' }} />}
                  </View>
                  <Text style={{ flex: 1, fontSize: 14, color: '#EEF1F5', fontFamily: 'Inter' }}>{spec}</Text>
                </Pressable>
              );
            })}
            {errors.includes('specialties') && <Text style={{ fontSize: 12, color: '#E2231A', marginTop: 4 }}>Selecciona al menos una especialidad</Text>}
          </>
        )}

        <View style={{ flexDirection: 'row', gap: 12 }}>
          <View style={{ flex: 1 }}><Text style={s.label}>PESO (KG)</Text><TextInput style={[s.input, errors.includes('weight') && s.inputErr]} value={weight} onChangeText={setWeight} placeholder="ej: 73.4" placeholderTextColor="#565E6E" keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Text style={s.label}>ALTURA (CM)</Text><TextInput style={[s.input, errors.includes('height') && s.inputErr]} value={height} onChangeText={setHeight} placeholder="ej: 175" placeholderTextColor="#565E6E" keyboardType="decimal-pad" /></View>
        </View>
        <Text style={s.label}>EDAD</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput style={[s.input, { flex: 1 }, errors.includes('age') && s.inputErr]} value={age} onChangeText={setAge} placeholder="ej: 30" placeholderTextColor="#565E6E" keyboardType="numeric" />
          <Text style={{ fontSize: 13, color: '#8A93A2' }}>años</Text>
        </View>
        <Text style={s.label}>OBJETIVO CALÓRICO</Text>
        <View style={s.segWrap}>
          {(['deficit', 'manten', 'super'] as Goal[]).map(g => (
            <Pressable key={g} style={[s.segOpt, goal === g && s.segActive]} onPress={() => setGoal(g)}>
              <Text style={[s.segTxt, goal === g && s.segTxtActive]} numberOfLines={1} maxFontSizeMultiplier={1.2}>{g === 'deficit' ? 'Déficit' : g === 'manten' ? 'Mantener' : 'Superávit'}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ height: 24 }} />
      </ScrollView>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={s.cta} onPress={finish}><Text style={s.ctaTxt}>Ir al dashboard →</Text></Pressable>
      </View>
      </KeyboardAvoidingView>
    </View>
  );

  // ===== STEP WHOOP-CONNECTED: confirmación breve tras el auth =====
  if (step === 'whoop-connected') return (
    <WhoopConnectedStep insetsBottom={insets.bottom} onContinue={() => setStep('profile')} />
  );

  // ===== STEP SUCCESS: LISTO =====
  if (step === 'success') return (
    <View style={[s.screen, { justifyContent: 'space-between' }]}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 22 }}>
        <View style={s.checkCircle}>
          <Svg width={40} height={40} viewBox="0 0 24 24"><Polyline points="6 12 10 16 18 8" fill="none" stroke="#2FBF71" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>
        <Text style={s.successTitle}>¡Todo listo!</Text>
        <Text style={s.successSub}>Crescen está configurado.{'\n'}Grow in balance.</Text>
        {/* Resumen */}
        <View style={s.summaryCard}>
          {!wearableModel ? (
            <>
              {isNutri && (
                <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                  <Text style={s.summaryKey}>Rol</Text>
                  <Text style={[s.summaryVal, { color: '#2FBF71' }]}>Nutricionista</Text>
                </View>
              )}
              <View style={[s.summaryRow, !isNutri ? { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' } : {}]}>
                <Text style={s.summaryKey}>Wearable</Text>
                <Text style={s.summaryVal}>No conectado</Text>
              </View>
              {!isNutri && (
                <>
                  <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                    <Text style={s.summaryKey}>Objetivo</Text>
                    <Text style={s.summaryVal}>{goal === 'deficit' ? '↓ Déficit' : goal === 'manten' ? '→ Mantener' : '↑ Superávit'}</Text>
                  </View>
                  <View style={s.summaryRow}>
                    <Text style={s.summaryKey}>Proteína</Text>
                    <Text style={[s.summaryVal, { fontFamily: 'JetBrains Mono' }]}>{protGoal || suggestedProt} g/día</Text>
                  </View>
                </>
              )}
            </>
          ) : (
            <>
              <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                <Text style={s.summaryKey}>Wearable</Text>
                <Text style={[s.summaryVal, { color: '#2FBF71' }]}>✓ Conectado</Text>
              </View>
              <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                <Text style={s.summaryKey}>Objetivo</Text>
                <Text style={s.summaryVal}>{goal === 'deficit' ? '↓ Déficit' : goal === 'manten' ? '→ Mantener' : '↑ Superávit'}</Text>
              </View>
              <View style={s.summaryRow}>
                <Text style={s.summaryKey}>Proteína</Text>
                <Text style={[s.summaryVal, { fontFamily: 'JetBrains Mono' }]}>{protGoal || suggestedProt} g/día</Text>
              </View>
            </>
          )}
        </View>
      </View>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        <Pressable style={s.cta} onPress={() => {
          // Non-nutri users go to link step (optional nutri code entry)
          if (!isNutri) {
            setStep('link');
          } else {
            if (Platform.OS === 'web') { localStorage.setItem('crescen_onboarded', 'true'); localStorage.setItem('crescen_profile', JSON.stringify({ name: userName, weight, height, age, goal, protGoal: protGoal || String(suggestedProt || 150), wearableModel })); }
            onComplete(userName, weight || '0', height || '0', age || '0', goal, protGoal || String(suggestedProt || 150), wearableModel, isNutri, specialties.length ? specialties : undefined);
          }
        }}><Text style={s.ctaTxt}>{isNutri ? 'Abrir Crescen →' : 'Continuar →'}</Text></Pressable>
      </View>
    </View>
  );

  // ===== STEP LINK: Vincular código nutricionista (solo pacientes) =====

  const handleRedeem = async () => {
    const code = linkCode.trim().toUpperCase();
    if (code.length !== 6) { setLinkError('El código debe tener 6 caracteres'); return; }
    setLinkLoading(true);
    setLinkError('');
    trackEvent('nutri_link_started', 'onboarding');
    try {
      const res = await authFetch('/functions/v1/nutri-invite', { body: { action: 'redeem', code } });
      if (!res) { setLinkError('Sesión expirada'); setLinkLoading(false); trackEvent('nutri_link_failed', 'onboarding', { reason: 'session_expired' }); return; }
      const data = await res.json();
      if (!res.ok) { setLinkError(data.error || 'Código inválido'); setLinkLoading(false); trackEvent('nutri_link_failed', 'onboarding', { reason: data.error || 'invalid_code' }); return; }
      setLinkSuccess(true);
      trackEvent('nutri_link_completed', 'onboarding');
      onLinked?.(); // Refresh subscription state so isNutriPatient updates immediately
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
    } catch (e) {
      setLinkError('Error de conexión');
    }
    setLinkLoading(false);
  };

  const finishOnboarding = () => {
    trackEvent('onboarding_completed', 'onboarding', { has_wearable: !!wearableModel });
    if (Platform.OS === 'web') { localStorage.setItem('crescen_onboarded', 'true'); localStorage.setItem('crescen_profile', JSON.stringify({ name: userName, weight, height, age, goal, protGoal: protGoal || String(suggestedProt || 150), wearableModel })); }
    onComplete(userName, weight || '0', height || '0', age || '0', goal, protGoal || String(suggestedProt || 150), wearableModel, isNutri, specialties.length ? specialties : undefined);
  };

  // step === 'link'
  return (
    <View style={[s.screen, { justifyContent: 'space-between' }]}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 60, alignItems: 'center' }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: 'rgba(62,120,214,0.12)', borderWidth: 1, borderColor: 'rgba(62,120,214,0.3)', alignItems: 'center', justifyContent: 'center', marginBottom: 24 }}>
          <Svg width={26} height={26} viewBox="0 0 24 24"><Path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" fill="none" stroke="#3E78D6" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>

        {linkSuccess ? (
          <>
            <View style={[s.checkCircle, { width: 72, height: 72, borderRadius: 36, marginBottom: 16 }]}>
              <Svg width={30} height={30} viewBox="0 0 24 24"><Polyline points="6 12 10 16 18 8" fill="none" stroke="#2FBF71" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
            </View>
            <Text style={[s.successTitle, { fontSize: 22, marginBottom: 8 }]}>¡Vinculado!</Text>
            <Text style={[s.successSub, { fontSize: 14 }]}>Tu nutricionista ahora puede ver tu progreso y ajustar tus objetivos.</Text>
          </>
        ) : (
          <>
            <Text style={[s.title, { textAlign: 'center', fontSize: 22 }]}>{NUTRI_LINK_ENABLED ? '¿Tienes un código de nutricionista?' : '¿Trabajas con un nutricionista?'}</Text>
            <Text style={[s.sub, { textAlign: 'center', maxWidth: 300 }]}>{NUTRI_LINK_ENABLED ? 'Si tu nutricionista te dio un código de vinculación, ingrésalo aquí para conectar tu cuenta.' : 'Muy pronto podrás vincular tu cuenta con un código para que siga tu progreso.'}</Text>

            {/* Gated por NUTRI_LINK_ENABLED: la vinculación aún no va a producción. Campo + botón
                deshabilitados con "Pronto" (opacity 0.5 + onPress no-op), mismo patrón que las
                fuentes no-Whoop. La pantalla se mantiene como anticipo de lo que viene. */}
            <TextInput
              style={[s.input, { width: '100%', maxWidth: 220, textAlign: 'center', fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 20, letterSpacing: 4, marginBottom: 12 }, linkError ? s.inputErr : null, !NUTRI_LINK_ENABLED && { opacity: 0.5 }]}
              value={linkCode}
              onChangeText={(t) => { if (!NUTRI_LINK_ENABLED) return; setLinkCode(t.toUpperCase().slice(0, 6)); setLinkError(''); }}
              placeholder={NUTRI_LINK_ENABLED ? 'ABC123' : 'PRONTO'}
              placeholderTextColor="#565E6E"
              autoCapitalize="characters"
              maxLength={6}
              editable={NUTRI_LINK_ENABLED}
            />
            {linkError ? <Text style={{ fontSize: 12, color: '#E2231A', marginBottom: 8 }}>{linkError}</Text> : null}

            <Pressable
              style={[s.cta, { width: '100%', maxWidth: 300, marginTop: 8, opacity: !NUTRI_LINK_ENABLED ? 0.5 : (linkLoading ? 0.6 : 1) }]}
              onPress={() => { if (!NUTRI_LINK_ENABLED) return; handleRedeem(); }}
              disabled={!NUTRI_LINK_ENABLED || linkLoading}
            >
              {linkLoading
                ? <ActivityIndicator color="#fff" />
                : <Text style={s.ctaTxt}>{NUTRI_LINK_ENABLED ? 'Vincular' : 'Vincular · Pronto'}</Text>
              }
            </Pressable>
          </>
        )}
      </ScrollView>

      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insets.bottom) + 16 }]}>
        {linkSuccess ? (
          <Pressable style={s.cta} onPress={finishOnboarding}>
            <Text style={s.ctaTxt}>Abrir Crescen →</Text>
          </Pressable>
        ) : !NUTRI_LINK_ENABLED ? (
          // Flag apagado: el campo no se puede usar → esta es la ÚNICA acción → botón primario.
          <Pressable style={s.cta} onPress={finishOnboarding}>
            <Text style={s.ctaTxt}>Continuar →</Text>
          </Pressable>
        ) : (
          // Flag encendido: acción secundaria (saltar la vinculación opcional).
          <Pressable style={{ alignItems: 'center', paddingVertical: 14 }} onPress={finishOnboarding}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: '#8A93A2', fontFamily: 'Inter' }}>No tengo código, continuar</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

// Post-auth confirmation. Confirms the Whoop connection before continuing to personal data,
// so the user isn't dropped straight into age/weight without any success signal.
// NO auto-advance: the screen stays until the user taps "Continuar". Una confirmación que se
// va sola no confirma nada — el usuario la ve el tiempo que quiera y avanza él.
function WhoopConnectedStep({ onContinue, insetsBottom }: { onContinue: () => void; insetsBottom: number }) {
  return (
    <View style={[s.screen, { justifyContent: 'space-between' }]}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 22 }}>
        <View style={s.checkCircle}>
          <Svg width={40} height={40} viewBox="0 0 24 24"><Polyline points="6 12 10 16 18 8" fill="none" stroke="#2FBF71" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>
        <Text style={s.successTitle}>Whoop conectado</Text>
        <Text style={s.successSub}>Preparando tus datos.{'\n'}Puede tardar un momento.</Text>
      </View>
      <View style={[s.ctaWrap, { paddingBottom: (Platform.OS === 'web' ? 0 : insetsBottom) + 16 }]}>
        <Pressable style={s.cta} onPress={onContinue}><Text style={s.ctaTxt}>Continuar →</Text></Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0A0C10' },
  scroll: { paddingHorizontal: 22, paddingBottom: 24 },

  // CTA
  ctaWrap: { paddingHorizontal: 22, paddingBottom: 16 },
  cta: { height: 56, backgroundColor: '#E2231A', borderRadius: 15, alignItems: 'center', justifyContent: 'center', shadowColor: '#E2231A', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 6 },
  ctaTxt: { fontSize: 16, fontWeight: '700', color: '#fff' },

  // Titles
  title: { fontSize: 25, fontWeight: '800', color: '#EEF1F5', lineHeight: 30, marginBottom: 10 },
  sub: { fontSize: 14, color: '#8A93A2', lineHeight: 21, marginBottom: 28 },

  // Step 1: Features
  featureCard: { flexDirection: 'row', alignItems: 'center', gap: 15, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 18, padding: 18, marginBottom: 16 },
  featureIcon: { width: 48, height: 48, borderRadius: 13, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  featureTitle: { fontSize: 16, fontWeight: '700', color: '#EEF1F5' },
  featureSub: { fontSize: 13, color: '#8A93A2', marginTop: 3 },

  // Step 2: Devices
  deviceRow: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 16, padding: 15, paddingHorizontal: 16, marginBottom: 12 },
  deviceIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#0A0C10', alignItems: 'center', justifyContent: 'center' },
  deviceName: { fontSize: 17, fontWeight: '700', color: '#EEF1F5' },
  deviceStatus: { fontSize: 12, color: '#565E6E', marginTop: 2 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: '#E2231A', alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#E2231A' },
  hint: { textAlign: 'center', fontSize: 12, color: '#565E6E', fontFamily: 'JetBrains Mono', marginVertical: 18 },

  // Step 3: Profile
  stepper: { flexDirection: 'row', justifyContent: 'center', gap: 7, marginBottom: 0 },
  stepDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.18)' },
  stepPill: { width: 22, height: 8, borderRadius: 4, backgroundColor: '#E2231A' },
  label: { fontSize: 10, letterSpacing: 0.8, color: '#8A93A2', fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 8, marginTop: 14 },
  input: { height: 50, backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.10)', borderRadius: 13, color: '#EEF1F5', fontSize: 15, paddingHorizontal: 14, fontFamily: 'Inter' },
  inputErr: { borderColor: '#E2231A' },
  segWrap: { flexDirection: 'row', backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)', borderRadius: 13, padding: 4, overflow: 'hidden', marginBottom: 4 },
  segOpt: { flex: 1, paddingVertical: 12, alignItems: 'center', borderRadius: 10 },
  segActive: { backgroundColor: '#E2231A' },
  segTxt: { fontSize: 13, color: '#8A93A2', fontWeight: '600', fontFamily: 'Inter' },
  segTxtActive: { color: '#fff' },

  // Step Success
  checkCircle: { width: 104, height: 104, borderRadius: 52, backgroundColor: 'rgba(47,191,113,0.12)', borderWidth: 1, borderColor: 'rgba(47,191,113,0.4)', alignItems: 'center', justifyContent: 'center' },
  successTitle: { fontSize: 32, fontWeight: '800', color: '#EEF1F5', textAlign: 'center' },
  successSub: { fontSize: 16, color: '#8A93A2', textAlign: 'center', lineHeight: 24, maxWidth: 280 },
  summaryCard: { backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 18, padding: 16, width: '100%' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  summaryKey: { fontSize: 14, color: '#8A93A2' },
  summaryVal: { fontSize: 14, fontWeight: '700', color: '#EEF1F5' },
});

// Concept carousel — reuses the app's design tokens (colors, Inter/JetBrains Mono, spacing).
const cs = StyleSheet.create({
  // Vertical scroll content: center the slide and let it grow; scrolls only if content is taller.
  slideScrollContent: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingVertical: 24 },
  // Content column: capped width so it doesn't stretch across wide screens (tablet native has no
  // maxWidth frame; web is already capped at 500 but this keeps the text column comfortable).
  slideInner: { width: '100%', maxWidth: 420, paddingHorizontal: 32, alignItems: 'center', gap: 16 },
  // Lámina de bienvenida: las featureCard son filas (ícono + texto) y necesitan ancho. El
  // slideInner ya aplica alignItems:center + maxWidth; este contenedor solo ocupa el 100% de
  // ESE ancho (sin margen negativo). El marginHorizontal:-16 anterior descentraba las tarjetas
  // (se veían pegadas a la izquierda, build 84): width:'100%' + alignSelf:'stretch' + margen
  // negativo peleaban con el centrado del padre. Full-width centrado, sin hack de margen.
  welcomeInner: { width: '100%' },
  bigNum: { fontSize: 48, fontWeight: '800', color: '#E2231A', fontFamily: 'JetBrains Mono', textAlign: 'center' },
  bigUnit: { fontSize: 16, color: '#8A93A2', fontFamily: 'JetBrains Mono', textAlign: 'center', marginTop: -8 },
  slideTitle: { fontSize: 22, fontWeight: '800', color: '#EEF1F5', textAlign: 'center', lineHeight: 30, fontFamily: 'Inter' },
  slideBody: { fontSize: 15, color: '#8A93A2', textAlign: 'center', lineHeight: 22, fontFamily: 'Inter', maxWidth: 300 },
  // Caption secundario (ej. concreto bajo la bajada). Tono más tenue (#565E6E = textFaint) y
  // menor que slideBody, para que se lea como "ejemplo" sin competir con la bajada. Solo lámina 6.
  slideCaption: { fontSize: 13, color: '#565E6E', textAlign: 'center', lineHeight: 19, fontFamily: 'Inter', maxWidth: 300 },
  // Section label — absolute overlay, top-right of each slide. Mono/uppercase/faint (same tokens
  // as sectionLabel/contrastLabel), so it reads as secondary and never competes with the bigNum.
  // position:absolute keeps it out of the flow → doesn't displace the centered content.
  sectionBadge: { position: 'absolute', top: 0, right: 8, fontSize: 10, fontWeight: '700', fontFamily: 'JetBrains Mono', letterSpacing: 0.8, color: '#565E6E', textTransform: 'uppercase' },
  contrastRow: { flexDirection: 'row', gap: 16, marginBottom: 8 },
  contrastCol: { flex: 1, alignItems: 'center', backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 18, paddingVertical: 22, paddingHorizontal: 12 },
  contrastLabel: { fontSize: 10, letterSpacing: 0.8, color: '#565E6E', fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 10, textAlign: 'center' },
  contrastNum: { fontSize: 30, fontWeight: '800', color: '#EEF1F5', fontFamily: 'JetBrains Mono' },
  contrastUnit: { fontSize: 12, color: '#8A93A2', fontFamily: 'JetBrains Mono', marginTop: 2 },
  dotsRow: { flexDirection: 'row', justifyContent: 'center', gap: 7, paddingVertical: 20 },
  dotInactive: { width: 8, height: 8, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.18)' },
  dotActive: { width: 22, height: 8, borderRadius: 4, backgroundColor: '#E2231A' },
});
