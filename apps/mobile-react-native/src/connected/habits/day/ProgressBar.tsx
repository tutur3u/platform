import React from 'react';
import { View } from 'react-native';
import { useTheme } from '../../../ui';

/** Only a picture of numbers that stand beside it. */
export function ProgressBar({ part }: { readonly part: number }) {
  const theme = useTheme();
  const width = Math.round(Math.min(1, Math.max(0, part)) * 100);
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        height: 8,
        overflow: 'hidden',
        borderRadius: theme.radius.full,
        backgroundColor: theme.colors.accent,
      }}
    >
      <View
        style={{
          height: '100%',
          width: `${width}%`,
          borderRadius: theme.radius.full,
          backgroundColor: theme.hues.green.ink,
        }}
      />
    </View>
  );
}
