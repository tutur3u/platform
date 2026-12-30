import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { Text, useTheme } from '../../ui';

export interface ChatFilterChipProps {
  label: string;
  selected: boolean;
  role: 'radio' | 'checkbox';
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}

export function ChatFilterChip({
  label,
  selected,
  role,
  disabled = false,
  onPress,
  testID,
}: ChatFilterChipProps) {
  const theme = useTheme();

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityLabel={label}
      accessibilityState={{
        checked: selected,
        selected,
        disabled,
      }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['3'],
          paddingVertical: theme.space['2'],
          borderRadius: theme.radius.full,
          borderColor: selected
            ? theme.colors.primary
            : theme.colors.borderStrong,
          backgroundColor: selected
            ? theme.colors.primary
            : theme.colors.surface,
          opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
        },
      ]}
    >
      <Text
        variant="ui-sm"
        tone={selected ? 'onPrimary' : 'default'}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
