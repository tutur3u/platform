import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { type SorbetHueName, useTheme } from './theme';

export type BadgeTone = 'neutral' | 'primary' | 'destructive' | SorbetHueName;

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  calm?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Badge({
  label,
  tone = 'neutral',
  calm = false,
  style,
  testID,
}: BadgeProps) {
  const theme = useTheme();

  const colors = (() => {
    switch (tone) {
      case 'neutral':
        return {
          bg: calm ? theme.hues.gray.calm : theme.hues.gray.fill,
          fg: theme.hues.gray.ink,
        };
      case 'primary':
        return {
          bg: theme.colors.accent,
          fg: theme.colors.foreground,
        };
      case 'destructive':
        return {
          bg: calm ? theme.hues.red.calm : theme.hues.red.fill,
          fg: theme.hues.red.ink,
        };
      default:
        return {
          bg: calm ? theme.hues[tone].calm : theme.hues[tone].fill,
          fg: theme.hues[tone].ink,
        };
    }
  })();

  return (
    <View
      testID={testID}
      style={[
        styles.badge,
        {
          backgroundColor: colors.bg,
          borderRadius: theme.radius.full,
          paddingHorizontal: theme.space['2'],
          paddingVertical: theme.space['0.5'],
        },
        style,
      ]}
    >
      <Text variant="small" style={{ color: colors.fg }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
