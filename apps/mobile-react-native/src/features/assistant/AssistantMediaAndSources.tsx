import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Button, Card, Sheet, Text, useTheme } from '../../ui';
import {
  buildCheckedChatLink,
  formatCheckedLinkLabel,
} from '../chat/chatMarkdownParser';
import type { AssistantGeneratedImageItem, SafeToolLink } from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export interface AssistantSourceLinkItemProps {
  url: string;
  title?: string | null;
  locale?: Locale;
  onRequestOpenLink?: (link: SafeToolLink) => void;
  testID?: string;
}

/**
 * Matches Flutter `AssistantSourceLink` (`assistant_source_link.dart`) with strict
 * HTTPS-only, non-local validation and visible host display.
 */
export function AssistantSourceLinkItem({
  url,
  title,
  locale = 'en',
  onRequestOpenLink,
  testID = 'assistant-source-link',
}: AssistantSourceLinkItemProps) {
  const m = getMessages(locale);
  const safeLink = resolveSafeToolUrl(url);
  if (!safeLink) return null;

  const trimmedTitle = title?.trim() ?? '';
  const checked = buildCheckedChatLink(
    safeLink.href,
    trimmedTitle.length > 0 ? trimmedTitle : undefined
  );
  const displayLabel = checked
    ? formatCheckedLinkLabel({
        ...checked,
        host: safeLink.host,
        displayHost: safeLink.host,
        href: safeLink.href,
      })
    : safeLink.host;

  return (
    <Button
      testID={testID}
      label={displayLabel}
      accessibilityLabel={formatMessage(
        m.chatLinkOpenHost,
        { host: safeLink.host },
        locale
      )}
      icon="link-outline"
      size="sm"
      variant="ghost"
      onPress={
        onRequestOpenLink ? () => onRequestOpenLink(safeLink) : undefined
      }
    />
  );
}

export interface AssistantGeneratedImageCardProps {
  /** Required account + workspace key; closes fullscreen viewer on change. */
  scopeKey: string;
  conversationId?: string | null;
  image: AssistantGeneratedImageItem;
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  locale?: Locale;
  testID?: string;
}

/**
 * Matches Flutter `_AssistantGeneratedImage` + `_AssistantGeneratedImageViewer`
 * (`assistant_tool_results_section.dart`, `assistant_generated_image_viewer.dart`):
 * loads an image only when the URL passes `resolveSafeToolUrl` and `isOwnMediaUrl`,
 * and opens fullscreen viewer only on tap.
 */
export function AssistantGeneratedImageCard({
  scopeKey,
  conversationId = null,
  image,
  isOwnMediaUrl,
  locale = 'en',
  testID,
}: AssistantGeneratedImageCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [failed, setFailed] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);

  useEffect(() => {
    setFailed(false);
    setViewerOpen(false);
  }, [scopeKey, conversationId, image.imageUrl]);

  const safeLink = resolveSafeToolUrl(image.imageUrl);
  const isAllowedOwnMedia =
    safeLink !== null &&
    typeof isOwnMediaUrl === 'function' &&
    isOwnMediaUrl(safeLink.href) === true;
  const alt = image.alt?.trim() || m.assistantToolGeneratedImage;

  if (!safeLink || !isAllowedOwnMedia || failed) {
    return (
      <Card
        testID={testID ?? `assistant-generated-image-error-${image.id}`}
        style={{ backgroundColor: theme.colors.surfaceSunken }}
      >
        <Text variant="small" tone="muted">
          {image.alt?.trim() || m.assistantToolImageUnavailable}
        </Text>
      </Card>
    );
  }

  return (
    <View testID={testID ?? `assistant-generated-image-${image.id}`}>
      <Card
        padded={false}
        onPress={() => setViewerOpen(true)}
        accessibilityLabel={`${alt} (${safeLink.host})`}
      >
        <Image
          source={{ uri: safeLink.href }}
          style={[styles.generatedThumb, { borderRadius: theme.radius.md }]}
          resizeMode="cover"
          onError={() => setFailed(true)}
          accessibilityLabel={alt}
        />
      </Card>

      <Sheet
        visible={viewerOpen}
        onClose={() => setViewerOpen(false)}
        title={m.assistantToolGeneratedImage}
        closeLabel={m.commonClose}
        testID="assistant-generated-image-viewer"
      >
        <View style={{ gap: theme.space['2'] }}>
          <Text variant="small" tone="muted">
            {safeLink.host}
          </Text>
          <Image
            source={{ uri: safeLink.href }}
            style={[styles.generatedFull, { borderRadius: theme.radius.md }]}
            resizeMode="contain"
            onError={() => {
              setFailed(true);
              setViewerOpen(false);
            }}
            accessibilityLabel={alt}
          />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  generatedThumb: { width: '100%', height: 220 },
  generatedFull: { width: '100%', height: 340 },
});
