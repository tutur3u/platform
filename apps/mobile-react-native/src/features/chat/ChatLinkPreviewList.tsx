import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { parseHttpUrl } from '../../logic/shared/url';
import { Card, Text, useTheme } from '../../ui';
import { hasPreviewText, resolveVisibleLinkPreviews } from './chatLinkPreviews';
import {
  extractNamedHostsFromText,
  labelDisplaysRealHost,
} from './chatMarkdownParser';
import { isServerConversationId } from './peopleSafety';
import type { ChatLinkPreviewData, ChatOpenLinkHandler } from './threadTypes';

export interface ChatLinkPreviewListProps {
  readonly conversationId: string;
  readonly messageSynced: boolean;
  readonly deleted?: boolean;
  readonly content: string;
  readonly externalChat?: boolean;
  /** Previews already resolved and sent by the server. The phone never fetches pages. */
  readonly previews?: readonly ChatLinkPreviewData[];
  readonly onOpenLink?: ChatOpenLinkHandler;
  readonly locale?: Locale;
  readonly testID?: string;
}

function resolveSiteDisplay(
  siteName: string | null | undefined,
  realHost: string | null
): string | null {
  const trimmedSite = siteName?.trim() ?? '';
  if (!realHost) {
    return trimmedSite.length > 0 ? trimmedSite : null;
  }
  if (trimmedSite.length === 0) return realHost;

  const lowerSite = trimmedSite.toLowerCase();
  const lowerHost = realHost.toLowerCase();
  if (lowerSite === lowerHost) return realHost;

  // If server-supplied siteName names a different host, show only the real host.
  const namedHosts = extractNamedHostsFromText(trimmedSite);
  if (namedHosts.some((named) => named !== lowerHost)) {
    return realHost;
  }
  if (labelDisplaysRealHost(trimmedSite, realHost)) {
    return trimmedSite;
  }
  return `${trimmedSite} · ${realHost}`;
}

/**
 * Renders server-resolved link preview cards under a synced message in a server
 * conversation. Uses only server-supplied title/description/siteName (no images,
 * no device network requests) and opens checked http/https addresses via callback.
 */
export const ChatLinkPreviewList = React.memo(function ChatLinkPreviewList({
  conversationId,
  messageSynced,
  deleted = false,
  content,
  externalChat = false,
  previews,
  onOpenLink,
  locale = 'en',
  testID = 'chat-link-previews',
}: ChatLinkPreviewListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const visible = useMemo(() => {
    if (
      deleted ||
      !messageSynced ||
      !isServerConversationId(conversationId) ||
      content.trim().length === 0
    ) {
      return [];
    }
    return resolveVisibleLinkPreviews(content, previews, { externalChat });
  }, [content, conversationId, deleted, externalChat, messageSynced, previews]);

  if (visible.length === 0) return null;

  return (
    <View testID={testID} style={[styles.list, { gap: theme.space['1.5'] }]}>
      {visible.map((preview, index) => {
        const parsed = parseHttpUrl(preview.url);
        const displayHost = parsed
          ? parsed.port !== null
            ? `${parsed.host}:${parsed.port}`
            : parsed.host
          : null;
        const siteLabel = resolveSiteDisplay(preview.siteName, displayHost);
        const title = preview.title?.trim() ?? '';
        const description = preview.description?.trim() ?? '';
        const canOpen = Boolean(parsed && onOpenLink);
        const a11yParts = [
          hasPreviewText(title) ? title : null,
          siteLabel,
          parsed
            ? formatMessage(
                m.chatLinkOpenHost,
                { host: displayHost ?? parsed.host },
                locale
              )
            : null,
        ].filter(Boolean);

        return (
          <Card
            key={`${preview.url}-${index}`}
            testID={`${testID}-card-${index}`}
            padded={false}
            accessibilityLabel={a11yParts.join(', ')}
            onPress={
              canOpen && parsed && onOpenLink
                ? () => {
                    void onOpenLink(parsed.href, parsed.host);
                  }
                : undefined
            }
            style={[
              styles.card,
              {
                padding: theme.space['3'],
                gap: theme.space['1'],
                borderRadius: theme.radius.md,
              },
            ]}
          >
            {siteLabel ? (
              <View style={[styles.siteRow, { gap: theme.space['1'] }]}>
                <Ionicons
                  name="globe-outline"
                  size={13}
                  color={theme.colors.mutedForeground}
                  accessible={false}
                  importantForAccessibility="no"
                />
                <Text
                  variant="small"
                  tone="muted"
                  numberOfLines={1}
                  style={styles.flex}
                >
                  {siteLabel}
                </Text>
              </View>
            ) : null}

            {hasPreviewText(title) ? (
              <Text variant="ui-sm" numberOfLines={2}>
                {title}
              </Text>
            ) : null}

            {hasPreviewText(description) ? (
              <Text variant="body-sm" tone="muted" numberOfLines={2}>
                {description}
              </Text>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  list: {
    width: '100%',
  },
  card: {
    width: '100%',
  },
  siteRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  flex: {
    flex: 1,
  },
});
