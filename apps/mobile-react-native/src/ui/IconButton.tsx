import React from 'react';
import {
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type IconName } from './Button';
import { useTheme } from './theme';

export type IconButtonVariant = 'ghost' | 'surface' | 'primary' | 'destructive';

export interface IconButtonProps {
  icon: IconName;
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress?: () => void;
  variant?: IconButtonVariant;
  size?: number;
  disabled?: boolean;
  selected?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  variant = 'ghost',
  size = 20,
  disabled = false,
  selected = false,
  testID,
  style,
}: IconButtonProps) {
  const theme = useTheme();
  const isDisabled = disabled || !onPress;
  const targetSize = theme.mobile.touchTarget;

  const bg = (() => {
    if (selected) return theme.colors.accent;
    switch (variant) {
      case 'primary':
        return theme.colors.primary;
      case 'surface':
        return theme.colors.surface;
      case 'destructive':
        return theme.hues.red.calm;
      case 'ghost':
        return 'transparent';
    }
  })();

  const color = (() => {
    switch (variant) {
      case 'primary':
        return theme.colors.primaryForeground;
      case 'destructive':
        return theme.colors.destructive;
      default:
        return theme.colors.foreground;
    }
  })();

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, selected }}
      disabled={isDisabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          minWidth: targetSize,
          minHeight: targetSize,
          borderRadius: theme.radius.control,
          backgroundColor: bg,
          borderWidth: variant === 'surface' ? 1 : 0,
          borderColor:
            variant === 'surface' ? theme.colors.border : 'transparent',
          opacity: isDisabled ? 0.45 : pressed ? 0.78 : 1,
        },
        style,
      ]}
    >
      <Ionicons
        name={icon}
        size={size}
        color={color}
        accessible={false}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
