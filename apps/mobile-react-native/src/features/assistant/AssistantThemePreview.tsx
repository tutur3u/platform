import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import { resolveAssistantThemePreviewColors } from './assistantThemeColors';
import type { AssistantThemePreferences } from './partsTypes';

export interface AssistantThemePreviewProps {
  value: AssistantThemePreferences;
  locale: Locale;
}

export function AssistantThemePreview({
  value,
  locale,
}: AssistantThemePreviewProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const colors = resolveAssistantThemePreviewColors(value, theme);

  return (
    <View
      testID="assistant-theme-preview"
      accessible
      accessibilityLabel={m.assistantThemePreview}
      style={[
        styles.container,
        {
          borderRadius: theme.radius.xl,
          borderColor: colors.borderColor,
          backgroundColor: colors.backdropBackground,
          padding: theme.space['3'],
          gap: theme.space['2'],
        },
      ]}
    >
      {colors.backdropAccentBand ? (
        <View
          testID="assistant-theme-preview-accent-band"
          pointerEvents="none"
          style={[
            styles.accentBand,
            {
              backgroundColor: colors.backdropAccentBand,
              opacity: colors.backdropBandOpacity,
            },
          ]}
        />
      ) : null}
      {colors.backdropSecondaryBand ? (
        <View
          testID="assistant-theme-preview-ombre-band"
          pointerEvents="none"
          style={[
            styles.ombreBand,
            {
              backgroundColor: colors.backdropSecondaryBand,
              opacity: colors.backdropBandOpacity,
            },
          ]}
        />
      ) : null}

      <View style={styles.userAlign}>
        <View
          testID="assistant-theme-preview-user-bubble"
          style={[
            styles.bubble,
            {
              backgroundColor: colors.userBubbleBackground,
              borderRadius: theme.radius.lg,
              padding: theme.space['3'],
            },
          ]}
        >
          <Text variant="body" style={{ color: colors.userBubbleText }}>
            {m.assistantThemePreviewUser}
          </Text>
        </View>
      </View>

      <View style={styles.assistantAlign}>
        <View
          testID="assistant-theme-preview-assistant-bubble"
          style={[
            styles.bubble,
            {
              backgroundColor: colors.assistantBubbleBackground,
              borderRadius: theme.radius.lg,
              padding: theme.space['3'],
            },
          ]}
        >
          <Text variant="body" style={{ color: colors.assistantBubbleText }}>
            {m.assistantThemePreviewAssistant}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  accentBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '55%',
  },
  ombreBand: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: '45%',
  },
  userAlign: {
    alignItems: 'flex-end',
  },
  assistantAlign: {
    alignItems: 'flex-start',
  },
  bubble: {
    maxWidth: '88%',
  },
});
