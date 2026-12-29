import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from './Text';
import { useTheme } from './theme';

export interface SectionProps {
  title?: string;
  description?: string;
  trailing?: React.ReactNode;
  grouped?: boolean;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Section({
  title,
  description,
  trailing,
  grouped = true,
  children,
  style,
}: SectionProps) {
  const theme = useTheme();

  return (
    <View style={[styles.root, { gap: theme.space['2'] }, style]}>
      {title || trailing ? (
        <View style={styles.headerRow}>
          <View style={styles.headerText}>
            {title ? (
              <Text variant="label" tone="muted" accessibilityRole="header">
                {title}
              </Text>
            ) : null}
            {description ? (
              <Text variant="body-sm" tone="muted">
                {description}
              </Text>
            ) : null}
          </View>
          {trailing}
        </View>
      ) : null}

      {grouped ? (
        <View
          style={[
            styles.group,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.lg,
            },
          ]}
        >
          {children}
        </View>
      ) : (
        children
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerText: {
    flex: 1,
    gap: 2,
  },
  group: {
    borderWidth: 1,
    overflow: 'hidden',
  },
});
