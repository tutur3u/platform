import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Modal } from './Modal';
import { Button } from './Button';
import { Text } from './Text';
import { useReducedMotion, useTheme } from './theme';

export interface DialogProps {
  visible: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  destructive?: boolean;
  confirmLoading?: boolean;
  /** For work that cancelling ends. */
  cancelWhileLoading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
  testID?: string;
  confirmTestID?: string;
}

export function Dialog({
  visible,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  confirmLoading = false,
  cancelWhileLoading = false,
  onConfirm,
  onCancel,
  children,
  testID,
  confirmTestID,
}: DialogProps) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion();

  const cancelBlocked = confirmLoading && !cancelWhileLoading;
  const handleCancel = () => {
    if (!cancelBlocked) onCancel();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={handleCancel}
      statusBarTranslucent
    >
      <View style={[styles.backdrop, { padding: theme.space['6'] }]}>
        <Pressable
          disabled={cancelBlocked}
          accessibilityRole="button"
          accessibilityLabel={cancelLabel}
          accessibilityState={{ disabled: cancelBlocked }}
          onPress={handleCancel}
          style={[styles.scrim, { backgroundColor: theme.colors.scrim }]}
        />
        <View
          testID={testID}
          accessibilityViewIsModal
          style={[
            styles.card,
            theme.shadow.lg,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.xl,
              padding: theme.space['5'],
              gap: theme.space['3'],
            },
          ]}
        >
          <Text variant="heading" accessibilityRole="header">
            {title}
          </Text>
          {description ? (
            <Text variant="body-sm" tone="muted">
              {description}
            </Text>
          ) : null}
          {children}
          <View
            style={[
              styles.actions,
              { gap: theme.space['2'], marginTop: theme.space['2'] },
            ]}
          >
            <Button
              label={cancelLabel}
              variant="outline"
              disabled={cancelBlocked}
              onPress={handleCancel}
              style={styles.actionButton}
            />
            <Button
              testID={confirmTestID}
              label={confirmLabel}
              variant={destructive ? 'destructive' : 'primary'}
              loading={confirmLoading}
              spinnerOverLabel
              onPress={onConfirm}
              style={styles.actionButton}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrim: {
    ...StyleSheet.absoluteFill,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    borderWidth: 1,
  },
  actions: {
    flexDirection: 'row',
    // A label that needs more than half the row goes above Cancel, uncut.
    flexWrap: 'wrap-reverse',
  },
  actionButton: {
    flexGrow: 1,
    minWidth: '47%',
    maxWidth: '100%',
  },
});
