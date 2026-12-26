import React from 'react';
import {
  Switch as RNSwitch,
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Text } from './Text';
import { useTheme } from './theme';

export interface SwitchProps {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label?: string;
  description?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Switch({
  value,
  onValueChange,
  label,
  description,
  accessibilityLabel,
  disabled = false,
  testID,
  style,
}: SwitchProps) {
  const theme = useTheme();

  const control = (
    <RNSwitch
      testID={label ? undefined : testID}
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={label ? undefined : accessibilityLabel}
      trackColor={{
        false: theme.colors.borderStrong,
        true: theme.colors.primary,
      }}
      thumbColor={theme.colors.surface}
      ios_backgroundColor={theme.colors.borderStrong}
    />
  );

  if (!label) {
    return (
      <View
        style={[
          styles.standalone,
          {
            minWidth: theme.mobile.touchTarget,
            minHeight: theme.mobile.touchTarget,
          },
          style,
        ]}
      >
        {control}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked: value, disabled }}
      onPress={() => onValueChange(!value)}
      style={[
        styles.row,
        {
          minHeight: theme.mobile.listRowMinHeight,
          gap: theme.space['3'],
          opacity: disabled ? 0.5 : 1,
        },
        style,
      ]}
    >
      <View style={styles.textBlock}>
        <Text variant="ui">{label}</Text>
        {description ? (
          <Text variant="body-sm" tone="muted">
            {description}
          </Text>
        ) : null}
      </View>
      <View pointerEvents="none">{control}</View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  standalone: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
});
