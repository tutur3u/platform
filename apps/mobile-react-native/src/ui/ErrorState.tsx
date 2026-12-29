import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, type IconName } from './Button';
import { Text } from './Text';
import { useTheme } from './theme';

export interface ErrorStateProps {
  title: string;
  description?: string;
  icon?: IconName;
  retryLabel?: string;
  onRetry?: () => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

export function ErrorState({
  title,
  description,
  icon = 'alert-circle-outline',
  retryLabel,
  onRetry,
  testID,
  style,
}: ErrorStateProps) {
  const theme = useTheme();

  return (
    <View
      testID={testID}
      accessibilityRole="alert"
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
            backgroundColor: theme.hues.red.calm,
            borderRadius: theme.radius.full,
          },
        ]}
        accessible={false}
      >
        <Ionicons
          name={icon}
          size={28}
          color={theme.hues.red.ink}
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
      {retryLabel && onRetry ? (
        <Button
          label={retryLabel}
          variant="outline"
          onPress={onRetry}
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
