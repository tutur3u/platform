import React from 'react';
import { View } from 'react-native';
import { Button, Text, useTheme } from '../../ui';

export function LoadMoreFooter({
  label,
  loading,
  error,
  onPress,
}: {
  readonly label: string;
  readonly loading: boolean;
  readonly error?: string | null;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={{ marginTop: theme.space['3'], gap: theme.space['2'] }}>
      {error ? (
        <Text variant="body-sm" tone="destructive" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      <Button
        testID="finance-load-more"
        label={label}
        variant="outline"
        loading={loading}
        onPress={onPress}
        fullWidth
      />
    </View>
  );
}
