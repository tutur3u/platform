import React from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { type IconName } from './Button';
import { Text } from './Text';
import { type SorbetHueName, useTheme } from './theme';

export interface ListRowProps {
  title: string;
  subtitle?: string;
  value?: string;
  leadingIcon?: IconName;
  leadingTone?: SorbetHueName | 'default' | 'destructive';
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  showChevron?: boolean;
  selected?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function ListRow({
  title,
  subtitle,
  value,
  leadingIcon,
  leadingTone = 'default',
  leading,
  trailing,
  showChevron = false,
  selected = false,
  destructive = false,
  disabled = false,
  divider = false,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  testID,
  style,
}: ListRowProps) {
  const theme = useTheme();
  const iconColors = (() => {
    if (leadingTone === 'destructive' || destructive) {
      return { bg: theme.hues.red.calm, fg: theme.colors.destructive };
    }
    if (leadingTone === 'default') {
      return { bg: theme.colors.accent, fg: theme.colors.foreground };
    }
    return {
      bg: theme.hues[leadingTone].calm,
      fg: theme.hues[leadingTone].ink,
    };
  })();

  const content = (
    <View
      style={[
        styles.row,
        {
          minHeight: theme.mobile.listRowMinHeight,
          paddingHorizontal: theme.space['4'],
          paddingVertical: theme.space['3'],
          gap: theme.space['3'],
          borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0,
          borderBottomColor: theme.colors.border,
          backgroundColor: selected ? theme.colors.accent : 'transparent',
        },
        style,
      ]}
    >
      {leading ? (
        leading
      ) : leadingIcon ? (
        <View
          style={[
            styles.iconTile,
            {
              backgroundColor: iconColors.bg,
              borderRadius: theme.radius.md,
            },
          ]}
          accessible={false}
        >
          <Ionicons
            name={leadingIcon}
            size={18}
            color={iconColors.fg}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>
      ) : null}

      <View
        style={styles.body}
        accessible={!onPress && Boolean(trailing)}
        accessibilityLabel={
          !onPress && trailing
            ? (accessibilityLabel ??
              [title, subtitle, value].filter(Boolean).join(', '))
            : undefined
        }
      >
        <Text variant="ui" tone={destructive ? 'destructive' : 'default'}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="body-sm" tone="muted">
            {subtitle}
          </Text>
        ) : null}
      </View>

      {value ? (
        <Text
          variant="body-sm"
          tone="muted"
          numberOfLines={1}
          style={styles.value}
        >
          {value}
        </Text>
      ) : null}

      {trailing}

      {showChevron ? (
        <Ionicons
          name="chevron-forward"
          size={18}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
      ) : null}
    </View>
  );

  if (!onPress) {
    const resolvedLabel =
      accessibilityLabel ?? [title, subtitle, value].filter(Boolean).join(', ');
    if (trailing) {
      return (
        <View testID={testID} accessibilityState={{ disabled, selected }}>
          {content}
        </View>
      );
    }
    return (
      <View
        testID={testID}
        accessible
        accessibilityLabel={resolvedLabel}
        accessibilityState={{ disabled, selected }}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={
        accessibilityLabel ??
        [title, subtitle, value].filter(Boolean).join(', ')
      }
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        opacity: disabled ? 0.45 : 1,
        backgroundColor: pressed ? theme.colors.hover : 'transparent',
      })}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    gap: 2,
  },
  value: {
    maxWidth: '40%',
  },
});
