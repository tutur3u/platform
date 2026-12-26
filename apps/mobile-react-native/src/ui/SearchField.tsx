import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { assertPlaceholder } from './placeholder';
import { useTheme } from './theme';

export interface SearchFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  clearLabel: string;
  onClear?: () => void;
  onSubmitEditing?: () => void;
  autoFocus?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
  clearLabel,
  onClear,
  onSubmitEditing,
  autoFocus = false,
  accessibilityLabel,
  testID,
  style,
}: SearchFieldProps) {
  assertPlaceholder('SearchField', placeholder);

  const theme = useTheme();
  const [focused, setFocused] = useState(false);

  const handleClear = () => {
    onChangeText('');
    onClear?.();
  };

  return (
    <View
      style={[
        styles.wrapper,
        {
          minHeight: Math.max(theme.control.lg, theme.mobile.touchTarget),
          paddingLeft: theme.space['3'],
          paddingRight: value.length > 0 ? theme.space['1'] : theme.space['3'],
          borderRadius: theme.radius.control,
          backgroundColor: theme.colors.surface,
          borderWidth: focused ? theme.focus.width : 1,
          borderColor: focused ? theme.colors.ring : theme.colors.borderStrong,
          gap: theme.space['2'],
        },
        style,
      ]}
    >
      <Ionicons
        name="search"
        size={18}
        color={theme.colors.mutedForeground}
        accessible={false}
        importantForAccessibility="no"
      />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.mutedForeground}
        returnKeyType="search"
        onSubmitEditing={onSubmitEditing}
        autoFocus={autoFocus}
        autoCapitalize="none"
        autoCorrect={false}
        allowFontScaling
        accessibilityRole="search"
        accessibilityLabel={accessibilityLabel ?? placeholder}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[
          styles.input,
          {
            color: theme.colors.foreground,
            fontSize: theme.mobile.inputFontSize,
            fontFamily: theme.typography.body.fontFamily,
          },
        ]}
      />
      {value.length > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          onPress={handleClear}
          style={[
            styles.clearButton,
            {
              minWidth: theme.mobile.touchTarget,
              minHeight: theme.mobile.touchTarget,
            },
          ]}
        >
          <Ionicons
            name="close-circle"
            size={18}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
  },
  input: {
    flex: 1,
    paddingVertical: 8,
  },
  clearButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
