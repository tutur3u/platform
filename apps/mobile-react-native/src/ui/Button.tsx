import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type ComponentProps } from 'react';
import { Text } from './Text';
import { useTheme } from './theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];
export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  loading?: boolean;
  /** The spinner covers the label, so the button keeps its width. */
  spinnerOverLabel?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  loading = false,
  spinnerOverLabel = false,
  disabled = false,
  fullWidth = false,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ButtonProps) {
  const theme = useTheme();
  const isDisabled = disabled || loading || !onPress;
  const isCovered = loading && spinnerOverLabel;

  const minHeight = Math.max(theme.control[size], theme.mobile.touchTarget);
  const horizontalPadding =
    size === 'sm'
      ? theme.space['3']
      : size === 'lg'
        ? theme.space['5']
        : theme.space['4'];

  const palette = (() => {
    switch (variant) {
      case 'primary':
        return {
          bg: theme.colors.primary,
          fg: theme.colors.primaryForeground,
          border: theme.colors.primary,
        };
      case 'secondary':
        return {
          bg: theme.colors.accent,
          fg: theme.colors.foreground,
          border: theme.colors.accent,
        };
      case 'outline':
        return {
          bg: theme.colors.surface,
          fg: theme.colors.foreground,
          border: theme.colors.borderStrong,
        };
      case 'ghost':
        return {
          bg: 'transparent',
          fg: theme.colors.foreground,
          border: 'transparent',
        };
      case 'destructive':
        return {
          bg: theme.colors.destructive,
          fg: theme.colors.destructiveForeground,
          border: theme.colors.destructive,
        };
    }
  })();

  const textTone =
    variant === 'primary'
      ? 'onPrimary'
      : variant === 'destructive'
        ? 'onDestructive'
        : 'default';

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight,
          paddingHorizontal: horizontalPadding,
          paddingVertical: theme.space['2'],
          borderRadius: theme.radius.control,
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: variant === 'outline' ? 1 : 0,
          opacity: isDisabled ? 0.45 : pressed ? 0.82 : 1,
        },
        fullWidth ? styles.fullWidth : undefined,
        style,
      ]}
    >
      <View style={[styles.content, { gap: theme.space['2'] }]}>
        {loading && !isCovered ? (
          <ActivityIndicator size="small" color={palette.fg} />
        ) : icon ? (
          <Ionicons
            name={icon}
            size={size === 'sm' ? 16 : 18}
            color={isCovered ? 'transparent' : palette.fg}
            accessible={false}
            importantForAccessibility="no"
          />
        ) : null}
        <Text
          variant={size === 'sm' ? 'ui-sm' : 'ui'}
          tone={textTone}
          numberOfLines={1}
          style={isCovered ? styles.covered : undefined}
        >
          {label}
        </Text>
        {isCovered ? (
          <ActivityIndicator
            testID="button-spinner"
            size="small"
            color={palette.fg}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  covered: {
    opacity: 0,
  },
  fullWidth: {
    width: '100%',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 1,
  },
});
