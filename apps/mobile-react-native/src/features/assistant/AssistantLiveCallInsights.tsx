import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Card, Text, useTheme } from '../../ui';
import type { AssistantLiveInsightCard } from './callTypes';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';

export interface AssistantLiveCallInsightsProps {
  cards: readonly AssistantLiveInsightCard[];
  locale?: Locale;
  onRequestOpenLink?: (link: SafeToolLink) => void;
}

/**
 * Renders tool-produced Live insight cards as untrusted plain text.
 * Links are validated via `resolveSafeToolUrl` (HTTPS only, non-local),
 * display their host inline, and require an explicit tap to open.
 */
export function AssistantLiveCallInsights({
  cards,
  locale = 'en',
  onRequestOpenLink,
}: AssistantLiveCallInsightsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (cards.length === 0) return null;

  return (
    <View testID="assistant-live-insights" style={{ gap: theme.space['2'] }}>
      <Text variant="label" tone="muted">
        {m.assistantLiveInsightsTitle}
      </Text>
      {cards.map((card) => {
        const safeLink =
          onRequestOpenLink && card.url ? resolveSafeToolUrl(card.url) : null;
        return (
          <Card
            key={card.id}
            testID={`assistant-live-insight-${card.id}`}
            style={{ gap: theme.space['1.5'] }}
          >
            <Text variant="ui-sm">{card.title}</Text>
            <Text variant="body-sm" tone="muted" selectable>
              {card.body}
            </Text>
            {safeLink && onRequestOpenLink ? (
              <View style={styles.linkRow}>
                <Text
                  testID={`assistant-live-insight-host-${card.id}`}
                  variant="small"
                  tone="muted"
                  style={styles.linkHost}
                  numberOfLines={1}
                >
                  {safeLink.host}
                </Text>
                <Button
                  testID={`assistant-live-insight-open-${card.id}`}
                  label={m.commonOpen}
                  icon="open-outline"
                  size="sm"
                  variant="outline"
                  onPress={() => onRequestOpenLink(safeLink)}
                />
              </View>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
  },
  linkHost: {
    flex: 1,
  },
});
