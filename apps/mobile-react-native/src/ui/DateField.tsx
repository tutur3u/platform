import React from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { assertPlaceholder, buildFieldAccessibilityLabel } from './placeholder';
import { Text } from './Text';
import { useTheme } from './theme';

export interface DateFieldProps {
  value: string | null;
  placeholder: string;
  onPress: () => void;
  label?: string;
  helperText?: string;
  errorText?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function DateField({
  value,
  placeholder,
  onPress,
  label,
  helperText,
  errorText,
  disabled = false,
  accessibilityLabel,
  testID,
  style,
}: DateFieldProps) {
  assertPlaceholder('DateField', placeholder);

  const theme = useTheme();
  const hasValue = value !== null && value.trim().length > 0;
  const displayText = hasValue ? value : placeholder;

  return (
    <View style={[styles.container, { gap: theme.space['1.5'] }, style]}>
      {label ? (
        <Text variant="ui-sm" tone="default">
          {label}
        </Text>
      ) : null}
      <Pressable
        testID={testID}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={buildFieldAccessibilityLabel({
          accessibilityLabel,
          label,
          placeholder,
          errorText,
          helperText,
        })}
        accessibilityValue={{ text: displayText }}
        accessibilityState={{ disabled }}
        onPress={onPress}
        style={({ pressed }) => [
          styles.field,
          {
            minHeight: Math.max(theme.control.lg, theme.mobile.touchTarget),
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            borderRadius: theme.radius.md,
            borderWidth: 1,
            borderColor: errorText
              ? theme.colors.destructive
              : theme.colors.fieldStroke,
            backgroundColor: disabled
              ? theme.colors.surfaceSunken
              : theme.colors.surface,
            opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Ionicons
          name="calendar-outline"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
        <Text
          variant="body"
          tone={hasValue ? 'default' : 'muted'}
          numberOfLines={1}
          style={styles.text}
        >
          {displayText}
        </Text>
      </Pressable>
      {errorText ? (
        <Text variant="small" tone="destructive" accessibilityRole="alert">
          {errorText}
        </Text>
      ) : helperText ? (
        <Text variant="small" tone="muted">
          {helperText}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  text: {
    flex: 1,
  },
});
