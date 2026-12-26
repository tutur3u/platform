import React, { useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { assertPlaceholder, buildFieldAccessibilityLabel } from './placeholder';
import { Sheet } from './Sheet';
import { Text } from './Text';
import { useTheme } from './theme';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

export interface SelectProps<T extends string = string> {
  value: T | null;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder: string;
  label?: string;
  helperText?: string;
  errorText?: string;
  closeLabel: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Select<T extends string = string>({
  value,
  options,
  onChange,
  placeholder,
  label,
  helperText,
  errorText,
  closeLabel,
  disabled = false,
  accessibilityLabel,
  testID,
  style,
}: SelectProps<T>) {
  assertPlaceholder('Select', placeholder);

  const theme = useTheme();
  const [open, setOpen] = useState(false);

  const selectedOption = options.find((opt) => opt.value === value);
  const displayText = selectedOption?.label ?? placeholder;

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
        accessibilityState={{ disabled, expanded: open }}
        onPress={() => {
          if (!disabled) setOpen(true);
        }}
        style={({ pressed }) => [
          styles.trigger,
          {
            minHeight: Math.max(theme.control.lg, theme.mobile.touchTarget),
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['2'],
            borderRadius: theme.radius.md,
            borderWidth: open ? theme.focus.width : 1,
            borderColor: errorText
              ? theme.colors.destructive
              : open
                ? theme.colors.ring
                : theme.colors.fieldStroke,
            backgroundColor: disabled
              ? theme.colors.surfaceSunken
              : theme.colors.surface,
            opacity: disabled ? 0.55 : pressed ? 0.85 : 1,
          },
        ]}
      >
        <Text
          variant="body"
          tone={selectedOption ? 'default' : 'muted'}
          numberOfLines={1}
          style={styles.valueText}
        >
          {displayText}
        </Text>
        <Ionicons
          name="chevron-down"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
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

      <Sheet
        visible={open && !disabled}
        onClose={() => setOpen(false)}
        title={label ?? placeholder}
        closeLabel={closeLabel}
        scrollable={false}
      >
        <FlatList
          data={options}
          keyExtractor={(item) => item.value}
          renderItem={({ item }) => {
            const isSelected = item.value === value;
            return (
              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={
                  item.description
                    ? `${item.label}, ${item.description}`
                    : item.label
                }
                accessibilityState={{ selected: isSelected }}
                onPress={() => {
                  if (disabled) return;
                  onChange(item.value);
                  setOpen(false);
                }}
                style={({ pressed }) => [
                  styles.optionRow,
                  {
                    minHeight: theme.mobile.listRowMinHeight,
                    paddingHorizontal: theme.space['3'],
                    paddingVertical: theme.space['2'],
                    borderRadius: theme.radius.md,
                    backgroundColor: isSelected
                      ? theme.colors.accent
                      : pressed
                        ? theme.colors.hover
                        : 'transparent',
                  },
                ]}
              >
                <View style={styles.optionText}>
                  <Text variant="ui">{item.label}</Text>
                  {item.description ? (
                    <Text variant="body-sm" tone="muted">
                      {item.description}
                    </Text>
                  ) : null}
                </View>
                {isSelected ? (
                  <Ionicons
                    name="checkmark"
                    size={18}
                    color={theme.colors.primary}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                ) : null}
              </Pressable>
            );
          }}
        />
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  valueText: {
    flex: 1,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  optionText: {
    flex: 1,
    gap: 2,
  },
});
