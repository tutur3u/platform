import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, type IconName } from './Button';
import { Text } from './Text';
import { useTheme } from './theme';

export type BannerTone = 'info' | 'warning' | 'error' | 'success' | 'offline';

export interface BannerProps {
  title: string;
  description?: string;
  tone?: BannerTone;
  icon?: IconName;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function Banner({
  title,
  description,
  tone = 'info',
  icon,
  actionLabel,
  onAction,
  testID,
  style,
}: BannerProps) {
  const theme = useTheme();

  const resolved = (() => {
    switch (tone) {
      case 'warning':
        return {
          hue: theme.hues.orange,
          defaultIcon: 'warning-outline' as IconName,
        };
      case 'error':
        return {
          hue: theme.hues.red,
          defaultIcon: 'alert-circle-outline' as IconName,
        };
      case 'success':
        return {
          hue: theme.hues.green,
          defaultIcon: 'checkmark-circle-outline' as IconName,
        };
      case 'offline':
        return {
          hue: theme.hues.gray,
          defaultIcon: 'cloud-offline-outline' as IconName,
        };
      case 'info':
      default:
        return {
          hue: theme.hues.blue,
          defaultIcon: 'information-circle-outline' as IconName,
        };
    }
  })();

  return (
    <View
      testID={testID}
      accessibilityRole={tone === 'error' ? 'alert' : 'summary'}
      style={[
        styles.container,
        {
          backgroundColor: resolved.hue.calm,
          borderColor: resolved.hue.fill,
          borderRadius: theme.radius.lg,
          padding: theme.space['3'],
          gap: theme.space['3'],
        },
        style,
      ]}
    >
      <Ionicons
        name={icon ?? resolved.defaultIcon}
        size={20}
        color={resolved.hue.ink}
        accessible={false}
        importantForAccessibility="no"
      />
      <View style={styles.textBlock}>
        <Text variant="ui-sm" style={{ color: resolved.hue.ink }}>
          {title}
        </Text>
        {description ? (
          <Text variant="body-sm" style={{ color: resolved.hue.ink }}>
            {description}
          </Text>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          size="sm"
          variant="outline"
          onPress={onAction}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
});
