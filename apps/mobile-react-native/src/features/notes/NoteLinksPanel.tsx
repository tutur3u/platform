import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Card, Text, useTheme, type IconName } from '../../ui';
import type { NoteLinkKind } from './partsTypes';
import type { NoteExternalLinkItem, NoteMentionTarget } from './editTypes';

export interface NoteLinksPanelProps {
  /** Required account + workspace scope. */
  scopeKey: string;
  /** Current note id. */
  noteId: string | null;
  /** Required locked-note fence: when true, renders nothing and offers no actions. */
  locked: boolean;
  /** Validated `https`/`http` links only. */
  externalLinks: readonly NoteExternalLinkItem[];
  /** Host-filtered workspace mentions only. */
  mentions: readonly NoteMentionTarget[];
  locale?: Locale;
  /** Called only on explicit user tap on a link row. */
  onPressExternalLink?: (link: NoteExternalLinkItem) => void;
  /** Called only on explicit user tap on a workspace mention chip. */
  onPressMention?: (target: NoteMentionTarget) => void;
  testID?: string;
}

const MENTION_ICON: Readonly<Record<NoteLinkKind, IconName>> = {
  task: 'checkmark-circle-outline',
  event: 'calendar-outline',
  finance: 'wallet-outline',
  note: 'document-text-outline',
  meeting: 'videocam-outline',
};

/**
 * Displays note links safely:
 * - Workspace links show ONLY mentions passed/authorized by the host.
 * - External links are strictly `https`/`http`, show their host, and open ONLY on tap via callback.
 * - Renders nothing when `locked === true` or no links exist.
 */
export function NoteLinksPanel({
  scopeKey: _scopeKey,
  noteId: _noteId,
  locked,
  externalLinks,
  mentions,
  locale = 'en',
  onPressExternalLink,
  onPressMention,
  testID = 'note-links-panel',
}: NoteLinksPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked || (externalLinks.length === 0 && mentions.length === 0)) {
    return null;
  }

  return (
    <Card testID={testID} style={{ gap: theme.space['3'] }}>
      <Text variant="ui-sm" tone="muted">
        {m.notesEditLink}
      </Text>

      {mentions.length > 0 ? (
        <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
          {mentions.map((mention) => (
            <Pressable
              key={`${mention.kind}:${mention.id}`}
              testID={`note-mention-${mention.kind}-${mention.id}`}
              accessibilityRole="button"
              accessibilityLabel={mention.displayName}
              disabled={!onPressMention}
              onPress={() => onPressMention?.(mention)}
              style={({ pressed }) => [
                styles.chip,
                {
                  minHeight: theme.mobile.touchTarget,
                  paddingHorizontal: theme.space['3'],
                  paddingVertical: theme.space['2'],
                  borderRadius: theme.radius.md,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surfaceSunken,
                  gap: theme.space['2'],
                  opacity: pressed ? 0.78 : 1,
                },
              ]}
            >
              <Ionicons
                name={MENTION_ICON[mention.kind]}
                size={16}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
              <Text variant="ui-sm" numberOfLines={1} style={styles.chipText}>
                {mention.displayName}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {externalLinks.length > 0 ? (
        <View style={{ gap: theme.space['2'] }}>
          {externalLinks.map((link, index) => {
            const targetLabel =
              link.host !== null
                ? formatMessage(
                    m.documentsLinkHost,
                    { host: link.host },
                    locale
                  )
                : link.displayTarget;
            return (
              <Pressable
                key={link.key}
                testID={`note-external-link-${index}`}
                accessibilityRole="button"
                accessibilityLabel={targetLabel}
                disabled={!onPressExternalLink}
                onPress={() => onPressExternalLink?.(link)}
                style={({ pressed }) => [
                  styles.linkRow,
                  {
                    minHeight: theme.mobile.touchTarget,
                    paddingHorizontal: theme.space['3'],
                    paddingVertical: theme.space['2'],
                    borderRadius: theme.radius.md,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surfaceSunken,
                    gap: theme.space['2'],
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="link-outline"
                  size={16}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
                <View style={styles.linkTextBlock}>
                  <Text variant="ui-sm" numberOfLines={1}>
                    {link.text}
                  </Text>
                  <Text
                    testID={`note-external-link-host-${index}`}
                    variant="small"
                    tone="muted"
                    numberOfLines={1}
                  >
                    {targetLabel}
                  </Text>
                </View>
                <Ionicons
                  name="open-outline"
                  size={16}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    maxWidth: '100%',
  },
  chipText: {
    flexShrink: 1,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  linkTextBlock: {
    flex: 1,
    gap: 2,
  },
});
