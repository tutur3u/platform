import React from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './IconButton';
import { Modal } from './Modal';
import { Text } from './Text';
import { useReducedMotion, useTheme } from './theme';

export interface SheetProps {
  visible: boolean;
  onClose: () => void;
  title?: string;
  closeLabel: string;
  dismissDisabled?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
  scrollable?: boolean;
  testID?: string;
}

export function Sheet({
  visible,
  onClose,
  title,
  closeLabel,
  dismissDisabled = false,
  children,
  footer,
  scrollable = true,
  testID,
}: SheetProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();

  const body = scrollable ? (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingBottom: theme.space['2'] }}
    >
      {children}
    </ScrollView>
  ) : (
    children
  );

  const handleClose = () => {
    if (!dismissDisabled) onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion ? 'none' : 'slide'}
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.root}
      >
        <Pressable
          disabled={dismissDisabled}
          accessibilityRole="button"
          accessibilityLabel={closeLabel}
          accessibilityState={{ disabled: dismissDisabled }}
          onPress={handleClose}
          style={[styles.scrim, { backgroundColor: theme.colors.scrim }]}
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          style={[
            styles.surface,
            theme.shadow.lg,
            {
              backgroundColor: theme.colors.surface,
              borderTopLeftRadius: theme.radius.sheet,
              borderTopRightRadius: theme.radius.sheet,
              borderColor: theme.colors.border,
              paddingHorizontal: theme.mobile.gutter,
              paddingTop: theme.space['2'],
              paddingBottom: Math.max(insets.bottom, theme.space['4']),
            },
          ]}
        >
          <View style={styles.handleRow} accessible={false}>
            <View
              style={{
                width: theme.mobile.sheetHandle.width,
                height: theme.mobile.sheetHandle.height,
                borderRadius: theme.radius.full,
                backgroundColor: theme.colors.borderStrong,
              }}
            />
          </View>
          {title ? (
            <View
              style={[
                styles.header,
                { marginBottom: theme.space['3'], gap: theme.space['2'] },
              ]}
            >
              <Text
                variant="heading"
                accessibilityRole="header"
                style={styles.title}
                numberOfLines={2}
              >
                {title}
              </Text>
              <IconButton
                icon="close"
                accessibilityLabel={closeLabel}
                disabled={dismissDisabled}
                onPress={handleClose}
              />
            </View>
          ) : null}
          <View style={styles.body}>{body}</View>
          {footer ? (
            <View style={{ marginTop: theme.space['3'] }}>{footer}</View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
  },
  surface: {
    maxHeight: '85%',
    borderTopWidth: 1,
  },
  handleRow: {
    alignItems: 'center',
    paddingVertical: 6,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  title: {
    flex: 1,
  },
  body: {
    flexShrink: 1,
  },
});
