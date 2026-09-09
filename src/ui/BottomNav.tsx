import React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Touchable } from './Touchable';
import { colors } from '../theme';
import Svg, { Circle, Rect, Path } from 'react-native-svg';

export type Tab = 'hoy' | 'progreso' | 'coach' | 'nutri';

interface Props {
  active: Tab;
  onChange: (tab: Tab) => void;
  showNutri?: boolean;
  nutriOnly?: boolean;
}

function IconHoy({ active }: { active: boolean }) {
  const c = active ? colors.brand : colors.textFaint;
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={11} cy={11} r={8} fill="none" stroke={c} strokeWidth={2} />
      <Circle cx={11} cy={11} r={3} fill={c} />
    </Svg>
  );
}

function IconProgreso({ active }: { active: boolean }) {
  const c = active ? colors.brand : colors.textFaint;
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Rect x={3} y={11} width={4} height={7} rx={1} fill={c} />
      <Rect x={9} y={6} width={4} height={12} rx={1} fill={c} />
      <Rect x={15} y={9} width={4} height={9} rx={1} fill={c} />
    </Svg>
  );
}

function IconCoach({ active }: { active: boolean }) {
  const c = active ? colors.brand : colors.textFaint;
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Rect x={3} y={4} width={16} height={11} rx={4} fill="none" stroke={c} strokeWidth={2} />
      <Path d="M8 15 L8 19 L12 15" fill={c} />
    </Svg>
  );
}

function IconNutri({ active }: { active: boolean }) {
  const c = active ? colors.brand : colors.textFaint;
  return (
    <Svg width={22} height={22} viewBox="0 0 22 22">
      <Circle cx={11} cy={8} r={4} fill="none" stroke={c} strokeWidth={2} />
      <Path d="M4 19c0-4 3.5-7 7-7s7 3 7 7" fill="none" stroke={c} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

const tabs: { key: Tab; label: string; Icon: React.FC<{ active: boolean }> }[] = [
  { key: 'hoy', label: 'Hoy', Icon: IconHoy },
  { key: 'progreso', label: 'Progreso', Icon: IconProgreso },
  { key: 'coach', label: 'Coach', Icon: IconCoach },
  { key: 'nutri', label: 'Pacientes', Icon: IconNutri },
];

export function BottomNav({ active, onChange, showNutri, nutriOnly }: Props) {
  const insets = useSafeAreaInsets();
  const visibleTabs = nutriOnly
    ? (showNutri ? tabs : tabs.filter(t => t.key !== 'nutri'))
    : showNutri ? tabs : tabs.filter(t => t.key !== 'nutri');

  return (
    <View style={[s.bar, { paddingBottom: Platform.OS === 'web' ? 2 : Math.max(insets.bottom, 2) }]}>
      {visibleTabs.map(({ key, label, Icon }) => {
        const disabled = nutriOnly && key !== 'nutri';
        return (
          <Touchable key={key} style={[s.item, disabled && { opacity: 0.3 }]} onPress={() => { if (!disabled) onChange(key); }} disabled={disabled}>
            <Icon active={active === key} />
            <Text style={[s.label, active === key && s.labelActive]} maxFontSizeMultiplier={1.2}>{label}</Text>
          </Touchable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.bgNav,
    paddingTop: 6,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  label: {
    fontSize: 10,
    fontWeight: '600',
    fontFamily: 'Inter',
    color: colors.textFaint,
  },
  labelActive: {
    color: colors.brand,
  },
});
