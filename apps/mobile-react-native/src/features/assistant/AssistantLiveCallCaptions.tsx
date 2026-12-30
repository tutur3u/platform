import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Card, Text, useTheme } from '../../ui';
import type { AssistantLiveCaption } from './callTypes';

export interface AssistantLiveCallCaptionsProps {
  captions: readonly AssistantLiveCaption[];
  assistantName: string;
  locale?: Locale;
  maxHeight?: number;
  testID?: string;
}

/**
 * Plain-text live captions drawer. Captions are untrusted speech/model output
 * and are always rendered as literal text without HTML or implicit actions.
 */
export function AssistantLiveCallCaptions({
  captions,
  assistantName,
  locale = 'en',
  maxHeight = 200,
  testID = 'assistant-live-call-captions',
}: AssistantLiveCallCaptionsProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const resolvedName = assistantName.trim() || m.assistantLiveTitle;

  return (
    <Card
      testID={testID}
      padded={false}
      accessibilityLabel={m.assistantLiveCallCaptions}
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surfaceSunken,
          maxHeight,
        },
      ]}
    >
      {captions.length === 0 ? (
        <View
          style={[
            styles.empty,
            {
              padding: theme.space['4'],
            },
          ]}
        >
          <Text variant="body-sm" tone="muted" align="center">
            {m.assistantLiveCallCaptionsEmpty}
          </Text>
        </View>
      ) : (
        <ScrollView
          nestedScrollEnabled
          contentContainerStyle={{
            padding: theme.space['4'],
            gap: theme.space['2'],
          }}
        >
          {captions.map((caption, index) => {
            const speaker = caption.fromAssistant
              ? resolvedName
              : m.assistantLiveCallYou;
            return (
              <View
                key={`${caption.fromAssistant ? 'a' : 'u'}-${index}`}
                style={styles.line}
              >
                <Text
                  variant="ui-sm"
                  tone={caption.fromAssistant ? 'blue' : 'muted'}
                >
                  {speaker}
                </Text>
                <Text variant="body-sm" selectable>
                  {caption.text}
                </Text>
              </View>
            );
          })}
        </ScrollView>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    minHeight: 72,
    overflow: 'hidden',
  },
  empty: {
    minHeight: 72,
    alignItems: 'center',
    justifyContent: 'center',
  },
  line: {
    gap: 2,
  },
});
