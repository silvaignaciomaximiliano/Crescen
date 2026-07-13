import React, { useState } from 'react';
import {
  View, Text, ScrollView, Pressable, StyleSheet,
  TextInput, Platform, ActivityIndicator,
} from 'react-native';
import Svg, { Path, Polyline, G } from 'react-native-svg';
import { useWhoopAuth } from '../hooks/useWhoopAuth';
import { CrescenLogo } from '../ui/CrescenLogo';

type Step = 'role' | 'welcome' | 'wearable' | 'profile' | 'nutri-name' | 'success';
type Goal = 'deficit' | 'manten' | 'super';

interface Props {
  onComplete: (name: string, weight: string, height: string, age: string, goal: Goal, protKg: string, wearableModel?: string, isNutri?: boolean, specialties?: string[]) => void;
  reconectarMode?: boolean;
  onCancel?: () => void;
  onSelectApple?: () => void;
}

export default function ScreenOnboarding({ onComplete, reconectarMode, onCancel, onSelectApple }: Props) {
  const [step, setStep] = useState<Step>(reconectarMode ? 'wearable' : 'role');
  const { status: whoopStatus, connect: whoopConnect, disconnect: whoopDisconnect } = useWhoopAuth();
  const connected = whoopStatus === 'connected';
  const connecting = whoopStatus === 'loading';
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [wearableModel, setWearableModel] = useState('');

  React.useEffect(() => { if (reconectarMode) whoopDisconnect(); }, [reconectarMode]);
  // Clear stale tokens from previous user (SecureStore persists across logouts)
  React.useEffect(() => {
    if (!reconectarMode) whoopDisconnect();
  }, []);
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    if (localStorage.getItem('whoop_tokens')) setStep('wearable');
  }, []);

  const [userName, setUserName] = useState('');
  const [weight, setWeight] = useState('');
  const [height, setHeight] = useState('');
  const [age, setAge] = useState('');
  const [goal, setGoal] = useState<Goal>('deficit');
  const [protKg, setProtKg] = useState('2.0');
  const [isNutri, setIsNutri] = useState(false);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const protGoal = weight && protKg ? Math.round(parseFloat(weight) * parseFloat(protKg)) : null;

  const finish = () => {
    const errs: string[] = [];
    if (!userName.trim() || userName.trim().length < 2) errs.push('name');
    if (!weight.trim()) errs.push('weight');
    if (!height.trim()) errs.push('height');
    if (!age.trim()) errs.push('age');
    if (isNutri && specialties.length === 0) errs.push('specialties');
    setErrors(errs);
    if (errs.length) return;
    setStep('success');
  };

  // ===== STEP ROLE: Selección de rol =====
  if (step === 'role') return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 56 }]} showsVerticalScrollIndicator={false}>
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
      <View style={s.ctaWrap}>
        <Pressable style={s.cta} onPress={() => setStep('welcome')}>
          <Text style={s.ctaTxt}>Continuar →</Text>
        </Pressable>
      </View>
    </View>
  );

  // ===== STEP WELCOME: Bienvenida adaptada al rol =====
  if (step === 'welcome') return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        <View style={{ alignItems: 'center', paddingTop: 60, paddingBottom: 44 }}>
          <CrescenLogo size={30} />
        </View>
        {(isNutri ? [
          { title: 'Tus pacientes', sub: 'Invita, gestiona objetivos y haz seguimiento', color: '#5B92E8', bg: 'rgba(62,120,214,.12)', bd: 'rgba(62,120,214,.3)', icon: 'M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M12 3a4 4 0 100 8 4 4 0 000-8M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75' },
          { title: 'Su nutrición', sub: 'Ve el registro de comidas en tiempo real', color: '#3FCB7F', bg: 'rgba(47,191,113,.12)', bd: 'rgba(47,191,113,.3)', icon: 'M12 3v18M8 7l4-4 4 4M8 21h8' },
          { title: 'Adherencia', sub: 'Monitorea el cumplimiento calórico y de macros', color: '#F26057', bg: 'rgba(226,35,26,.1)', bd: 'rgba(226,35,26,.3)', icon: 'M22 11.08V12a10 10 0 11-5.93-9.14M22 4L12 14.01l-3-3' },
        ] : [
          { title: 'Tu recuperación', sub: 'Recovery, sueño y esfuerzo desde tu wearable', color: '#5B92E8', bg: 'rgba(62,120,214,.12)', bd: 'rgba(62,120,214,.3)', icon: 'M4 14l4-6 4 4 6-8' },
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
      <View style={s.ctaWrap}>
        <Pressable style={s.cta} onPress={() => setStep('wearable')}><Text style={s.ctaTxt}>Comenzar →</Text></Pressable>
      </View>
    </View>
  );

  // ===== STEP WEARABLE =====
  if (step === 'wearable') return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 56 }]} showsVerticalScrollIndicator={false}>
        {isNutri && !connected ? (
          <>
            <Text style={s.title}>¿Quieres conectar tu wearable?</Text>
            <Text style={s.sub}>Accede a tu balance calórico y progreso deportivo. Si solo gestionarás pacientes, puedes continuar sin conectarlo.</Text>
          </>
        ) : (
          <>
            <Text style={s.title}>¿Qué usas para medir tu recuperación?</Text>
            <Text style={s.sub}>Sincronizamos tu recovery, sueño, esfuerzo y gasto calórico diario.</Text>
          </>
        )}

        {[
          { id: 'whoop', name: 'Whoop', available: true, icon: 'M13 2L3 14h9l-1 8 10-12h-9l1-8' },
          { id: 'apple', name: 'Apple Watch', available: true, icon: 'M12 2a7 7 0 0 0-7 7v6a7 7 0 0 0 14 0V9a7 7 0 0 0-7-7z' },
          { id: 'garmin', name: 'Garmin', available: false, icon: 'M12 22c5.5 0 10-4.5 10-10S17.5 2 12 2 2 6.5 2 12s4.5 10 10 10zM12 6v6l4 2' },
          { id: 'oura', name: 'Oura', available: false, icon: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4a6 6 0 1 1 0 12 6 6 0 0 0 0-12z' },
          { id: 'huawei', name: 'Huawei', available: false, icon: 'M12 2v20M2 12h20M7 7l10 10M17 7L7 17' },
        ].map(d => {
          const active = d.id === 'whoop' && connected;
          const isConnecting = connecting && connectingId === d.id;
          return (
            <Pressable key={d.id} style={[s.deviceRow, active && { borderColor: '#E2231A' }, !d.available && { opacity: 0.5 }]} onPress={() => {
              if (d.id === 'apple' && onSelectApple) { setConnectingId('apple'); onSelectApple(); return; }
              if (d.available && !connected) { setConnectingId(d.id); whoopConnect(); }
            }} disabled={!d.available || connected}>
              <View style={s.deviceIcon}>
                <Svg width={20} height={20} viewBox="0 0 24 24"><Path d={d.icon} fill="none" stroke={active ? '#E2231A' : d.available ? '#A8B0BD' : '#565E6E'} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" /></Svg>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.deviceName, !d.available && { color: '#A8B0BD' }]}>{d.name}</Text>
                <Text style={[s.deviceStatus, active && { color: '#2FBF71' }]}>{active ? '✓ Conectado' : isConnecting ? 'Conectando...' : d.available ? 'Disponible' : 'Próximamente'}</Text>
              </View>
              {active && <View style={s.radio}><View style={s.radioDot} /></View>}
            </Pressable>
          );
        })}

        {/* Model field — shown right after connection */}
        {connected && (
          <View style={{ marginTop: 12, marginBottom: 8 }}>
            <Text style={s.label}>MODELO DE TU DISPOSITIVO</Text>
            <TextInput
              style={[s.input, !wearableModel.trim() && errors.includes('model') && s.inputErr]}
              value={wearableModel}
              onChangeText={setWearableModel}
              placeholder="Ej: Whoop 4.0, Apple Watch Ultra 2"
              placeholderTextColor="#565E6E"
            />
          </View>
        )}
      </ScrollView>
      <View style={s.ctaWrap}>
        {isNutri && !connected ? (
          <View style={{ gap: 12 }}>
            <Pressable style={{ alignItems: 'center', paddingVertical: 12 }} onPress={() => setStep('nutri-name')}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: '#8A93A2' }}>Continuar sin wearable</Text>
            </Pressable>
          </View>
        ) : isNutri && connected ? (
          <Pressable style={s.cta} onPress={() => setStep('profile')}>
            <Text style={s.ctaTxt}>Continuar →</Text>
          </Pressable>
        ) : (
          <Pressable style={[s.cta, !connected && { opacity: 0.4 }]} onPress={() => {
            if (connected) { reconectarMode ? setStep('success') : setStep('profile'); }
          }} disabled={!connected}>
            <Text style={s.ctaTxt}>Continuar →</Text>
          </Pressable>
        )}
        {reconectarMode && onCancel && <Pressable onPress={onCancel} style={{ alignItems: 'center', marginTop: 12 }}><Text style={{ fontSize: 13, color: '#8A93A2' }}>Cancelar</Text></Pressable>}
      </View>
    </View>
  );

  // ===== STEP NUTRI-NAME: Nombre + Especialidades =====
  if (step === 'nutri-name') return (
    <View style={s.screen}>
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 30 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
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
      <View style={s.ctaWrap}>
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
      <ScrollView contentContainerStyle={[s.scroll, { paddingTop: 30 }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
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
              <Text style={[s.segTxt, goal === g && s.segTxtActive]}>{g === 'deficit' ? '↓ Déficit' : g === 'manten' ? '→ Mantener' : '↑ Superávit'}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={s.label}>OBJETIVO PROTEÍNA</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput style={[s.input, { flex: 0, width: 70, textAlign: 'center', fontFamily: 'JetBrains Mono', fontWeight: '700', fontSize: 16 }]} value={protKg} onChangeText={setProtKg} keyboardType="decimal-pad" />
          <Text style={{ fontSize: 13, color: '#8A93A2' }}>g/kg</Text>
          {protGoal && <Text style={{ fontSize: 12, color: '#E2231A', fontFamily: 'JetBrains Mono', marginLeft: 8 }}>= {protGoal}g/día</Text>}
        </View>
        <View style={{ height: 24 }} />
      </ScrollView>
      <View style={s.ctaWrap}>
        <Pressable style={s.cta} onPress={finish}><Text style={s.ctaTxt}>Ir al dashboard →</Text></Pressable>
      </View>
    </View>
  );

  // ===== STEP SUCCESS: LISTO =====
  return (
    <View style={[s.screen, { justifyContent: 'space-between' }]}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingHorizontal: 22 }}>
        <View style={s.checkCircle}>
          <Svg width={40} height={40} viewBox="0 0 24 24"><Polyline points="6 12 10 16 18 8" fill="none" stroke="#2FBF71" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        </View>
        <Text style={s.successTitle}>¡Todo listo!</Text>
        <Text style={s.successSub}>Crescen está configurado.{'\n'}Grow in balance.</Text>
        {/* Resumen */}
        <View style={s.summaryCard}>
          {isNutri && !connected ? (
            <>
              <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                <Text style={s.summaryKey}>Rol</Text>
                <Text style={[s.summaryVal, { color: '#2FBF71' }]}>Nutricionista</Text>
              </View>
              <View style={s.summaryRow}>
                <Text style={s.summaryKey}>Wearable</Text>
                <Text style={s.summaryVal}>No conectado</Text>
              </View>
            </>
          ) : (
            <>
              <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                <Text style={s.summaryKey}>Dispositivo</Text>
                <Text style={[s.summaryVal, { color: '#2FBF71' }]}>✓ Conectado</Text>
              </View>
              <View style={[s.summaryRow, { borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.06)' }]}>
                <Text style={s.summaryKey}>Objetivo</Text>
                <Text style={s.summaryVal}>{goal === 'deficit' ? '↓ Déficit' : goal === 'manten' ? '→ Mantener' : '↑ Superávit'}</Text>
              </View>
              <View style={s.summaryRow}>
                <Text style={s.summaryKey}>Proteína</Text>
                <Text style={[s.summaryVal, { fontFamily: 'JetBrains Mono' }]}>{protKg} g/kg{protGoal ? ` · ${protGoal} g/día` : ''}</Text>
              </View>
            </>
          )}
        </View>
      </View>
      <View style={s.ctaWrap}>
        <Pressable style={s.cta} onPress={() => {
          if (Platform.OS === 'web') { localStorage.setItem('crescen_onboarded', 'true'); localStorage.setItem('crescen_profile', JSON.stringify({ name: userName, weight, height, age, goal, protKg, wearableModel })); }
          onComplete(userName, weight || '0', height || '0', age || '0', goal, protKg || '0', wearableModel, isNutri, specialties.length ? specialties : undefined);
        }}><Text style={s.ctaTxt}>Abrir Crescen →</Text></Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#0A0C10' },
  scroll: { paddingHorizontal: 22, paddingBottom: 24 },

  // CTA
  ctaWrap: { paddingHorizontal: 22, paddingBottom: 40 },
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
  segTxt: { fontSize: 13, color: '#8A93A2' },
  segTxtActive: { color: '#fff', fontWeight: '700' },

  // Step Success
  checkCircle: { width: 104, height: 104, borderRadius: 52, backgroundColor: 'rgba(47,191,113,0.12)', borderWidth: 1, borderColor: 'rgba(47,191,113,0.4)', alignItems: 'center', justifyContent: 'center' },
  successTitle: { fontSize: 32, fontWeight: '800', color: '#EEF1F5', textAlign: 'center' },
  successSub: { fontSize: 16, color: '#8A93A2', textAlign: 'center', lineHeight: 24, maxWidth: 280 },
  summaryCard: { backgroundColor: '#14181F', borderWidth: 1, borderColor: 'rgba(255,255,255,0.07)', borderRadius: 18, padding: 16, width: '100%' },
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 12 },
  summaryKey: { fontSize: 14, color: '#8A93A2' },
  summaryVal: { fontSize: 14, fontWeight: '700', color: '#EEF1F5' },
});
