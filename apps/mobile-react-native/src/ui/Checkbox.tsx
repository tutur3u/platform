import React from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from './Text';
import { useTheme } from './theme';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Checkbox({
  checked,
  onChange,
  label,
  accessibilityLabel,
  disabled = false,
  testID,
  style,
}: CheckboxProps) {
  const theme = useTheme();

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked, disabled }}
      onPress={() => onChange(!checked)}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: theme.mobile.touchTarget,
          minWidth: theme.mobile.touchTarget,
          gap: theme.space['3'],
          opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.box,
          {
            borderRadius: theme.radius.sm,
            borderColor: checked
              ? theme.colors.primary
              : theme.colors.fieldStroke,
            backgroundColor: checked
              ? theme.colors.primary
              : theme.colors.surface,
          },
        ]}
      >
        {checked ? (
          <Ionicons
            name="checkmark"
            size={15}
            color={theme.colors.primaryForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        ) : null}
      </View>
      {label ? (
        <Text variant="body" style={styles.label}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  box: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    flexShrink: 1,
  },
});
