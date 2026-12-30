import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Badge, Button, Card, Section, Switch, Text, useTheme } from '../../ui';
import type { MeetParticipantItem } from './types';

export interface MeetLobbySectionProps {
  locale: Locale;
  offline: boolean;
  isHost: boolean;
  micEnabled: boolean;
  cameraEnabled: boolean;
  inviteUrl: string | null;
  participants: readonly MeetParticipantItem[];
  waitingParticipants?: readonly { id: string; name: string }[];
  actionLocked: boolean;
  onChangeMic: (enabled: boolean) => void;
  onChangeCamera: (enabled: boolean) => void;
  onJoinCall?: () => void;
  onShareInvite?: (url: string) => void;
  onAdmitWaiting?: (participantId: string) => void;
  onDeclineWaiting?: (participantId: string) => void;
}

export function MeetLobbySection({
  locale,
  offline,
  isHost,
  micEnabled,
  cameraEnabled,
  inviteUrl,
  participants,
  waitingParticipants,
  actionLocked,
  onChangeMic,
  onChangeCamera,
  onJoinCall,
  onShareInvite,
  onAdmitWaiting,
  onDeclineWaiting,
}: MeetLobbySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      <Card testID="meet-lobby-card">
        <View style={{ gap: theme.space['3'] }}>
          <Text variant="heading" accessibilityRole="header">
            {m.meetReadyToJoin}
          </Text>
          <Text variant="small" tone="muted">
            {m.meetPreviewPrivate}
          </Text>
          <Switch
            testID="meet-lobby-mic"
            label={m.meetMicrophone}
            value={micEnabled}
            onValueChange={onChangeMic}
          />
          <Switch
            testID="meet-lobby-camera"
            label={m.meetCamera}
            value={cameraEnabled}
            onValueChange={onChangeCamera}
          />
          {onJoinCall ? (
            <Button
              testID="meet-lobby-join"
              label={m.meetJoin}
              variant="primary"
              loading={actionLocked}
              disabled={offline || actionLocked}
              onPress={onJoinCall}
              fullWidth
            />
          ) : null}
        </View>
      </Card>

      {inviteUrl && onShareInvite ? (
        <Button
          testID="meet-detail-invite"
          label={m.meetInvitePeople}
          variant="outline"
          onPress={() => onShareInvite(inviteUrl)}
          fullWidth
        />
      ) : null}

      {isHost && waitingParticipants && waitingParticipants.length > 0 ? (
        <Section title={m.meetParticipantsAndInvite}>
          <View style={{ gap: theme.space['2'] }}>
            {waitingParticipants.map((guest) => (
              <Card key={guest.id} testID={`meet-waiting-${guest.id}`}>
                <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                  <Text variant="ui-sm" style={styles.flex}>
                    {guest.name}
                  </Text>
                  <View style={[styles.row, { gap: theme.space['1'] }]}>
                    {onAdmitWaiting ? (
                      <Button
                        testID={`meet-admit-${guest.id}`}
                        label={m.meetAdmit}
                        size="sm"
                        variant="primary"
                        disabled={actionLocked}
                        onPress={() => onAdmitWaiting(guest.id)}
                      />
                    ) : null}
                    {onDeclineWaiting ? (
                      <Button
                        testID={`meet-decline-${guest.id}`}
                        label={m.meetDecline}
                        size="sm"
                        variant="destructive"
                        disabled={actionLocked}
                        onPress={() => onDeclineWaiting(guest.id)}
                      />
                    ) : null}
                  </View>
                </View>
              </Card>
            ))}
          </View>
        </Section>
      ) : null}

      <Section title={m.meetParticipants}>
        {participants.length > 0 ? (
          <View style={{ gap: theme.space['2'] }}>
            {participants.map((p) => (
              <Card key={p.id} testID={`meet-participant-${p.id}`}>
                <View style={styles.rowBetween}>
                  <Text variant="ui-sm">{p.name}</Text>
                  <Badge
                    label={p.muted ? m.meetMute : m.meetMicrophone}
                    tone={p.muted ? 'neutral' : 'green'}
                  />
                </View>
              </Card>
            ))}
          </View>
        ) : (
          <View style={{ padding: theme.space['4'] }}>
            <Text variant="body-sm" tone="muted">
              {m.meetNoParticipants}
            </Text>
          </View>
        )}
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
