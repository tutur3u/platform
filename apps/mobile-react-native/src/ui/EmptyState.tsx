import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, type IconName } from './Button';
import { Text } from './Text';
import { type SorbetHueName, useTheme } from './theme';

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: IconName;
  tone?: SorbetHueName;
  actionLabel?: string;
  onAction?: () => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({
  title,
  description,
  icon = 'albums-outline',
  tone = 'gray',
  actionLabel,
  onAction,
  testID,
  style,
}: EmptyStateProps) {
  const theme = useTheme();
  const hue = theme.hues[tone];

  return (
    <View
      testID={testID}
      style={[
        styles.root,
        {
          paddingHorizontal: theme.space['6'],
          paddingVertical: theme.space['8'],
          gap: theme.space['3'],
        },
        style,
      ]}
    >
      <View
        style={[
          styles.iconCircle,
          {
            backgroundColor: hue.calm,
            borderRadius: theme.radius.full,
          },
        ]}
        accessible={false}
      >
        <Ionicons
          name={icon}
          size={28}
          color={hue.ink}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>
      <Text variant="heading" align="center">
        {title}
      </Text>
      {description ? (
        <Text
          variant="body-sm"
          tone="muted"
          align="center"
          style={styles.description}
        >
          {description}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          variant="primary"
          onPress={onAction}
          style={{ marginTop: theme.space['2'] }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircle: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  description: {
    maxWidth: 320,
  },
});
