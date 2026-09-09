import React from 'react';
import { Pressable, PressableProps, StyleProp, ViewStyle } from 'react-native';

/**
 * Touchable — Pressable with built-in press + web-hover feedback.
 *
 * WHY: the app migrated to Pressable, which (unlike TouchableOpacity) gives NO feedback
 * unless you pass a style FUNCTION with `pressed`. Almost every inline Pressable had a
 * static style → no visual signal on tap (and no hover on web). This wraps that so a
 * mechanical Pressable→Touchable swap adds feedback without rewriting each style.
 *
 * - press:   opacity `pressedOpacity` (default 0.6 — visible even on small icons/chips;
 *            0.85 like PrimaryButton is imperceptible at 20px).
 * - hover:   web only. `hovered` is always false on native (no pointer), so no Platform
 *            branch needed. Subtle (0.85), and press wins over hover when both are true.
 * - cursor:  'pointer' on web (RN Web respects it; native ignores it). DISABLED → no
 *            cursor:pointer and no hover/press, so a disabled button never looks clickable.
 *
 * Migration: change `<Pressable ... style={X}>` to `<Touchable ... style={X}>`. `style`
 * (object, array, OR function) is preserved and composed with the feedback. All other
 * Pressable props pass through. Do NOT migrate PrimaryButton (it has its own feedback).
 */
interface TouchableProps extends PressableProps {
  pressedOpacity?: number;
}

export function Touchable({ style, pressedOpacity = 0.6, disabled, ...rest }: TouchableProps) {
  return (
    <Pressable
      disabled={disabled}
      {...rest}
      style={(state) => {
        const { pressed, hovered } = state as { pressed: boolean; hovered?: boolean };
        // Resolve the caller's style (function/object/array) with the same state, so a
        // pre-existing `pressed`-based style keeps working and is composed, not replaced.
        const userStyle = typeof style === 'function' ? style(state) : style;
        return [
          // Web-only cursor. When disabled, use 'default' so it doesn't look clickable.
          { cursor: disabled ? 'default' : 'pointer' } as unknown as ViewStyle,
          userStyle as StyleProp<ViewStyle>,
          // Disabled: never apply hover/press feedback (the caller's own disabled style
          // — e.g. opacity 0.3/0.5 in `userStyle` — still applies).
          !disabled && hovered ? { opacity: 0.85 } : null,
          !disabled && pressed ? { opacity: pressedOpacity } : null,
        ];
      }}
    />
  );
}
