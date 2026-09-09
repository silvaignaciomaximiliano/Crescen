import React, { useEffect } from 'react';
import { View, Modal, Pressable, StyleSheet, Platform, KeyboardAvoidingView, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme';
import { addBreadcrumb } from '../lib/sentry';

interface Props {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Use KeyboardAvoidingView (for modals with text inputs) */
  avoidKeyboard?: boolean;
  /** Additional style for the card */
  cardStyle?: ViewStyle;
  /** Identifier for Sentry breadcrumb on open (helps trace last modal before a freeze) */
  name?: string;
}

/**
 * BottomSheetModal — modal that slides up from the bottom with proper safe area insets.
 *
 * RULES (for any developer creating a new modal):
 * 1. Always use this component instead of raw <Modal> + overlay + card pattern.
 * 2. The bottom inset is applied automatically on Android (where Modal windows
 *    don't inherit the parent SafeAreaView). On iOS the overlay's flex layout
 *    already avoids the home indicator.
 * 3. The card uses maxHeight: 85% to prevent covering the status bar.
 * 4. Tap-outside-to-dismiss is handled via the overlay Pressable.
 *
 * TEXT RULES (apply inside children):
 * - Buttons and labels: maxFontSizeMultiplier={1.2}, numberOfLines={1}
 * - Content text (explanations, body): no multiplier limit (accessibility)
 */
export function BottomSheetModal({ visible, onClose, children, avoidKeyboard, cardStyle, name }: Props) {
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (visible) {
      addBreadcrumb({ category: 'ui.modal', message: `open modal: ${name ?? 'BottomSheetModal'}`, level: 'info' });
    }
  }, [visible, name]);

  const content = (
    <Pressable style={styles.overlay} onPress={onClose}>
      <Pressable
        style={[
          styles.card,
          // Android: Modal renders in its own window, outside parent SafeAreaView.
          // Must add bottom inset to prevent content from going behind the nav bar.
          // iOS: the overlay's justifyContent: 'flex-end' already respects the safe area
          // because Modal on iOS does account for the home indicator in its layout.
          Platform.OS === 'android' && { paddingBottom: insets.bottom + 24 },
          cardStyle,
        ]}
        onPress={() => {}} // Prevent tap propagation to overlay
      >
        <View style={styles.grabber} />
        {children}
      </Pressable>
    </Pressable>
  );

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      {avoidKeyboard ? (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          {content}
        </KeyboardAvoidingView>
      ) : (
        content
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: colors.bgCard,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 24,
    paddingTop: 14,
    maxHeight: '85%',
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignSelf: 'center',
    marginBottom: 16,
  },
});
