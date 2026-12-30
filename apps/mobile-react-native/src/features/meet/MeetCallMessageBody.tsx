import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Text, useTheme } from '../../ui';
import { parseChatTextSegments } from './callHelpers';

export interface MeetCallMessageBodyProps {
  body: string;
  locale?: Locale;
  onRequestOpenLink?: (link: { href: string; host: string }) => void;
  testID?: string;
}

/**
 * Renders participant-authored chat messages as plain text with checked
 * https/mailto links (`http` stays plain text). Shows the destination host on
 * every link and never renders HTML or remote images.
 */
export function MeetCallMessageBody({
  body,
  locale = 'en',
  onRequestOpenLink,
  testID,
}: MeetCallMessageBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const segments = parseChatTextSegments(body);

  if (segments.length === 0) {
    return null;
  }

  const hasLinks = segments.some((segment) => segment.kind === 'link');
  if (!hasLinks) {
    return (
      <Text testID={testID} variant="body-sm" selectable>
        {body}
      </Text>
    );
  }

  return (
    <View testID={testID} style={{ gap: theme.space['1'] }}>
      <Text variant="body-sm" selectable>
        {body}
      </Text>
      <View style={[styles.linkRow, { gap: theme.space['1.5'] }]}>
        {segments.map((segment, index) => {
          if (segment.kind !== 'link') return null;
          const hostLabel = formatMessage(
            m.meetLinkHostLabel,
            { host: segment.host },
            locale
          );
          return (
            <Pressable
              key={`${segment.href}-${index}`}
              testID={testID ? `${testID}-link-${index}` : undefined}
              accessibilityRole="link"
              accessibilityLabel={`${m.meetOpenLink}, ${hostLabel}`}
              disabled={!onRequestOpenLink}
              onPress={
                onRequestOpenLink
                  ? () =>
                      onRequestOpenLink({
                        href: segment.href,
                        host: segment.host,
                      })
                  : undefined
              }
              style={({ pressed }) => [
                styles.linkChip,
                {
                  minHeight: theme.mobile.touchTarget,
                  paddingHorizontal: theme.space['2'],
                  paddingVertical: theme.space['1'],
                  borderRadius: theme.radius.md,
                  borderColor: theme.hues.blue.fill,
                  backgroundColor: theme.hues.blue.calm,
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text variant="small" tone="blue" numberOfLines={1}>
                {hostLabel}
              </Text>
              <Text variant="body-sm" tone="blue" numberOfLines={1}>
                {segment.href}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  linkRow: {
    flexDirection: 'column',
  },
  linkChip: {
    borderWidth: 1,
    justifyContent: 'center',
  },
});
