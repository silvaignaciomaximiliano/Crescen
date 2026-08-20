/**
 * Apple logo glyph — monochrome.
 * Path sourced from Apple Sign in with Apple resources (official SF Symbol outline).
 * https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple
 *
 * Color should be the contrast color of the button background (white on dark, black on light).
 * DO NOT place any other logo alongside it on the same button.
 */
import React from 'react';
import Svg, { Path } from 'react-native-svg';

interface Props {
  size?: number;
  color?: string;
}

export function AppleLogo({ size = 20, color = '#FFFFFF' }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M17.05 20.28c-.98.95-2.05.88-3.08.4-1.09-.5-2.08-.51-3.22 0-1.43.64-2.18.46-3.04-.4C3.79 16.17 4.36 9.63 8.74 9.39c1.23.06 2.09.7 2.81.73.98-.2 1.92-.77 2.97-.7 1.26.1 2.2.59 2.82 1.49-2.59 1.55-1.97 4.96.38 5.91-.46 1.2-.98 2.37-1.67 3.46zM12.03 9.31c-.15-2.34 1.84-4.36 4.03-4.56.29 2.6-2.34 4.54-4.03 4.56z"
        fill={color}
      />
    </Svg>
  );
}
