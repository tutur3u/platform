import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  IconButton,
  Text,
  TextField,
  useTheme,
} from '../../ui';
import { MEET_CHAT_MAX_LENGTH } from './callHelpers';
import type { MeetCallAdmission, MeetPersonalChatTurn } from './callTypes';
import { MeetCallMessageBody } from './MeetCallMessageBody';

export interface MeetCallPersonalChatPanelProps {
  admission: MeetCallAdmission;
  locale?: Locale;
  turns: readonly MeetPersonalChatTurn[];
  draft: string;
  onChangeDraft: (text: string) => void;
  pending: boolean;
  errorText: string | null;
  offline: boolean;
  canAsk: boolean;
  canShareToRoom: boolean;
  onAsk: () => void;
  onRequestShare: (initialText: string) => void;
  onRequestOpenLink?: (link: { href: string; host: string }) => void;
}

export function MeetCallPersonalChatPanel({
  admission,
  locale = 'en',
  turns,
  draft,
  onChangeDraft,
  pending,
  errorText,
  offline,
  canAsk,
  canShareToRoom,
  onAsk,
  onRequestShare,
  onRequestOpenLink,
}: MeetCallPersonalChatPanelProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (admission !== 'admitted') {
    return null;
  }

  return (
    <View style={{ gap: theme.space['3'] }}>
      <Banner tone="info" title={m.meetPrivateHint} />

      {errorText ? (
        <Banner
          testID="meet-private-mira-error"
          tone="error"
          title={errorText}
        />
      ) : null}

      <ScrollView
        style={styles.messageList}
        contentContainerStyle={{ gap: theme.space['2'] }}
      >
        {turns.length === 0 ? (
          <Text variant="body-sm" tone="muted">
            {m.meetPrivateEmpty}
          </Text>
        ) : (
          turns.map((turn) => (
            <Card key={turn.id} testID={`meet-private-turn-${turn.id}`}>
              <View style={{ gap: theme.space['1.5'] }}>
                <Text variant="small" tone="muted">
                  {turn.assistant ? m.meetMiraCost : m.meetYou}
                </Text>
                <MeetCallMessageBody
                  body={turn.body}
                  locale={locale}
                  onRequestOpenLink={onRequestOpenLink}
                  testID={`meet-private-turn-body-${turn.id}`}
                />
                {turn.assistant && canShareToRoom ? (
                  <Button
                    testID={`meet-private-share-${turn.id}`}
                    label={m.meetShareWithEveryone}
                    size="sm"
                    variant="outline"
                    disabled={offline}
                    onPress={() =>
                      onRequestShare(
                        turn.body.length > MEET_CHAT_MAX_LENGTH
                          ? turn.body.slice(0, MEET_CHAT_MAX_LENGTH)
                          : turn.body
                      )
                    }
                  />
                ) : null}
              </View>
            </Card>
          ))
        )}
      </ScrollView>

      {pending ? (
        <ActivityIndicator size="small" color={theme.colors.primary} />
      ) : null}

      <View style={[styles.composerRow, { gap: theme.space['2'] }]}>
        <View style={styles.flex}>
          <TextField
            testID="meet-assistant-input"
            value={draft}
            onChangeText={onChangeDraft}
            placeholder={m.meetAskMira}
            maxLength={MEET_CHAT_MAX_LENGTH}
            editable={!pending && !offline && canAsk}
            returnKeyType="send"
            onSubmitEditing={onAsk}
          />
        </View>
        <IconButton
          testID="meet-assistant-send"
          icon="send-outline"
          variant="primary"
          accessibilityLabel={m.meetSend}
          disabled={!canAsk || pending || offline || draft.trim().length === 0}
          onPress={onAsk}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end' },
  messageList: { maxHeight: 280 },
});
