import React, { useState } from 'react';
import {
  StyleSheet,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {
  assertPlaceholder,
  buildFieldAccessibilityLabel,
  Text,
  useTheme,
} from '../../ui';

export interface FinanceAmountFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  label?: string;
  helperText?: string;
  errorText?: string;
  editable?: boolean;
  showAmounts: boolean;
  keyboardType?: KeyboardTypeOptions;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Amount input styled with Sorbet tokens that obscures its contents when
 * finance amounts are hidden.
 */
export function FinanceAmountField({
  value,
  onChangeText,
  placeholder,
  label,
  helperText,
  errorText,
  editable = true,
  showAmounts,
  keyboardType = 'numbers-and-punctuation',
  accessibilityLabel,
  testID,
  style,
}: FinanceAmountFieldProps) {
  assertPlaceholder('FinanceAmountField', placeholder);

  const theme = useTheme();
  const [focused, setFocused] = useState(false);

  const borderColor = errorText
    ? theme.colors.destructive
    : focused
      ? theme.colors.ring
      : theme.colors.fieldStroke;

  return (
    <View style={[styles.container, { gap: theme.space['1.5'] }, style]}>
      {label ? (
        <Text variant="ui-sm" tone="default">
          {label}
        </Text>
      ) : null}
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.mutedForeground}
        editable={editable}
        secureTextEntry={!showAmounts}
        keyboardType={keyboardType}
        returnKeyType="done"
        allowFontScaling
        accessibilityLabel={buildFieldAccessibilityLabel({
          accessibilityLabel,
          label,
          placeholder,
          errorText,
          helperText,
        })}
        accessibilityState={{ disabled: !editable }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.input,
          {
            minHeight: Math.max(theme.control.lg, theme.mobile.touchTarget),
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            borderRadius: theme.radius.md,
            borderColor,
            borderWidth: focused ? theme.focus.width : 1,
            backgroundColor: editable
              ? theme.colors.surface
              : theme.colors.surfaceSunken,
            color: theme.colors.foreground,
            fontSize: theme.mobile.inputFontSize,
            fontFamily: theme.typography.body.fontFamily,
          },
        ]}
      />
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
  input: {
    width: '100%',
  },
});
