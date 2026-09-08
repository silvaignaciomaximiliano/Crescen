import { useState, useEffect } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * useKeyboardHeight — current on-screen keyboard height (0 when hidden).
 *
 * ORIGIN: extracted verbatim from RegistrarSheet's inline "Android fix" (the only
 * screen that reliably avoided the keyboard on Android). Inside an RN <Modal>,
 * Android's windowSoftInputMode/adjustResize does NOT apply, so a KeyboardAvoidingView
 * with behavior does little — the working pattern is: measure the keyboard height and
 * render a spacer of that height at the end of the ScrollView so the focused field can
 * scroll above the keyboard.
 *
 * iOS branch preserved exactly as RegistrarSheet had it (keyboardWillShow/Hide) so iOS
 * behavior is unchanged wherever this hook replaces the inline listener.
 */
export function useKeyboardHeight(): number {
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, (e) => setKbHeight(e.endCoordinates.height));
    const hideSub = Keyboard.addListener(hideEvent, () => setKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, []);
  return kbHeight;
}
