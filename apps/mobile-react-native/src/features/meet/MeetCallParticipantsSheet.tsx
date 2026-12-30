import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  EmptyState,
  IconButton,
  ListRow,
  Section,
  Sheet,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { getNonAdmittedMessageKey } from './callHelpers';
import type {
  MeetCallAdmission,
  MeetCallApprovedParticipant,
  MeetCallParticipant,
  MeetCallWaitingParticipant,
} from './callTypes';
import { buildMeetInviteUrl } from './meetHelpers';

export interface MeetCallParticipantsSheetProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  visible: boolean;
  onClose: () => void;
  meetOrigin: string;
  roomCode?: string | null;
  selfUserId: string;
  participants: readonly MeetCallParticipant[];
  waitingParticipants?: readonly MeetCallWaitingParticipant[];
  approvedParticipants?: readonly MeetCallApprovedParticipant[];
  canAdmitWaiting?: boolean;
  canDeclineWaiting?: boolean;
  canMuteParticipant?: boolean;
  canRemoveParticipant?: boolean;
  canForgetApproval?: boolean;
  offline?: boolean;
  locale?: Locale;
  onShareInvite?: (url: string) => void;
  onAdmitWaiting?: (userId: string) => void | Promise<void>;
  onDeclineWaiting?: (userId: string) => void | Promise<void>;
  onMuteParticipant?: (userId: string) => void | Promise<void>;
  onRemoveParticipant?: (userId: string) => void | Promise<void>;
  onForgetApproval?: (userId: string) => void | Promise<void>;
}

export function MeetCallParticipantsSheet({
  scopeKey,
  admission,
  visible,
  onClose,
  meetOrigin,
  roomCode = null,
  selfUserId,
  participants,
  waitingParticipants = [],
  approvedParticipants = [],
  canAdmitWaiting = false,
  canDeclineWaiting = false,
  canMuteParticipant = false,
  canRemoveParticipant = false,
  canForgetApproval = false,
  offline = false,
  locale = 'en',
  onShareInvite,
  onAdmitWaiting,
  onDeclineWaiting,
  onMuteParticipant,
  onRemoveParticipant,
  onForgetApproval,
}: MeetCallParticipantsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [selectedParticipantId, setSelectedParticipantId] = useState<
    string | null
  >(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submittedKeys, setSubmittedKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );

  const epochRef = useRef(0);
  const actionEpochRef = useRef(0);
  const submittedKeysRef = useRef<Set<string>>(new Set());

  const actionLock = useSubmitLock({
    onError: () => {
      if (actionEpochRef.current === epochRef.current) {
        setActionError(m.commonSomethingWentWrong);
      }
    },
  });

  const resetAll = () => {
    epochRef.current += 1;
    submittedKeysRef.current = new Set();
    setSubmittedKeys(new Set());
    setSelectedParticipantId(null);
    setActionError(null);
  };

  useEffect(() => {
    resetAll();
  }, [scopeKey]);

  useEffect(() => {
    if (admission !== 'admitted') {
      resetAll();
    }
  }, [admission]);

  const canModerateAny =
    (canMuteParticipant && Boolean(onMuteParticipant)) ||
    (canRemoveParticipant && Boolean(onRemoveParticipant));

  const selectedParticipant = useMemo(
    () =>
      selectedParticipantId
        ? (participants.find(
            (p) => p.id === selectedParticipantId && p.id !== selfUserId
          ) ?? null)
        : null,
    [participants, selectedParticipantId, selfUserId]
  );

  useEffect(() => {
    if (!canModerateAny || !selectedParticipant) {
      setSelectedParticipantId(null);
    }
  }, [canModerateAny, selectedParticipant]);

  // Prune submitted keys for entries that have left their lists or settled.
  useEffect(() => {
    const waitingIds = new Set(waitingParticipants.map((w) => w.id));
    const activeById = new Map(participants.map((p) => [p.id, p]));
    const approvedIds = new Set(approvedParticipants.map((a) => a.id));
    let changed = false;
    const next = new Set(submittedKeysRef.current);

    for (const key of next) {
      const [kind, id] = key.split(':');
      if (!id) continue;
      if (kind === 'waiting' && !waitingIds.has(id)) {
        next.delete(key);
        changed = true;
      } else if (kind === 'remove' && !activeById.has(id)) {
        next.delete(key);
        changed = true;
      } else if (kind === 'mute') {
        const target = activeById.get(id);
        if (!target || !target.micEnabled) {
          next.delete(key);
          changed = true;
        }
      } else if (kind === 'forget' && !approvedIds.has(id)) {
        next.delete(key);
        changed = true;
      }
    }

    if (changed) {
      submittedKeysRef.current = next;
      setSubmittedKeys(next);
    }
  }, [participants, waitingParticipants, approvedParticipants]);

  if (admission !== 'admitted') {
    const messageKey = getNonAdmittedMessageKey(admission);
    return (
      <Sheet
        visible={visible}
        onClose={onClose}
        title={m.meetParticipants}
        closeLabel={m.commonClose}
        testID="meet-participants-sheet"
      >
        <EmptyState
          testID="meet-participants-gated-state"
          icon={
            admission === 'waiting' ? 'time-outline' : 'lock-closed-outline'
          }
          title={m[messageKey]}
        />
      </Sheet>
    );
  }

  const inviteUrl = buildMeetInviteUrl(meetOrigin, roomCode);
  const showWaitingSection =
    (canAdmitWaiting || canDeclineWaiting) && waitingParticipants.length > 0;
  const showApprovedSection =
    canForgetApproval && approvedParticipants.length > 0;

  const markSubmitted = (key: string) => {
    const next = new Set(submittedKeysRef.current);
    next.add(key);
    submittedKeysRef.current = next;
    setSubmittedKeys(next);
  };

  const unmarkSubmitted = (key: string) => {
    const next = new Set(submittedKeysRef.current);
    if (next.delete(key)) {
      submittedKeysRef.current = next;
      setSubmittedKeys(next);
    }
  };

  const runOnceAction = (
    dedupeKey: string,
    fn: () => void | Promise<void>,
    onDone?: () => void
  ) => {
    if (
      offline ||
      actionLock.isLocked ||
      submittedKeysRef.current.has(dedupeKey)
    ) {
      return;
    }
    const epoch = epochRef.current;
    actionEpochRef.current = epoch;
    setActionError(null);
    markSubmitted(dedupeKey);

    actionLock.run(async () => {
      try {
        await fn();
        if (epochRef.current === epoch) {
          onDone?.();
        }
      } catch (error) {
        if (epochRef.current === epoch) {
          unmarkSubmitted(dedupeKey);
        }
        throw error;
      }
    });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={onClose}
        dismissDisabled={actionLock.isLocked}
        title={m.meetParticipants}
        closeLabel={m.commonClose}
        testID="meet-participants-sheet"
      >
        <View style={{ gap: theme.space['4'] }}>
          {actionError ? (
            <Banner
              testID="meet-participants-error"
              tone="error"
              title={actionError}
            />
          ) : null}

          {inviteUrl && onShareInvite ? (
            <Section>
              <ListRow
                testID="meet-participants-invite"
                title={m.meetInvitePeople}
                subtitle={m.meetInvitePeopleHint}
                leadingIcon="person-add-outline"
                onPress={() => onShareInvite(inviteUrl)}
              />
            </Section>
          ) : null}

          <Section title={m.meetParticipants}>
            {participants.map((person, index) => {
              const isSelf = person.id === selfUserId;
              const showModerationButton = !isSelf && canModerateAny;
              return (
                <ListRow
                  key={person.id}
                  testID={`meet-call-participant-${person.id}`}
                  title={person.name}
                  subtitle={person.handRaised ? m.meetRaiseHand : undefined}
                  leadingIcon="person-outline"
                  divider={index < participants.length - 1}
                  trailing={
                    showModerationButton ? (
                      <IconButton
                        testID={`meet-participant-actions-${person.id}`}
                        icon="ellipsis-horizontal"
                        variant="surface"
                        disabled={actionLock.isLocked || offline}
                        accessibilityLabel={`${m.meetParticipantActions}: ${person.name}`}
                        onPress={() => setSelectedParticipantId(person.id)}
                      />
                    ) : (
                      <Badge
                        label={
                          person.micEnabled
                            ? m.meetMicOnStatus
                            : m.meetMicMutedStatus
                        }
                        tone={person.micEnabled ? 'green' : 'neutral'}
                        calm
                      />
                    )
                  }
                />
              );
            })}
          </Section>

          {showWaitingSection ? (
            <Section title={m.meetWaitingRoomSection}>
              {waitingParticipants.map((guest, index) => {
                const key = `waiting:${guest.id}`;
                const locked =
                  offline || actionLock.isLocked || submittedKeys.has(key);
                return (
                  <ListRow
                    key={guest.id}
                    testID={`meet-call-waiting-${guest.id}`}
                    title={guest.name}
                    leadingIcon="hourglass-outline"
                    divider={index < waitingParticipants.length - 1}
                    trailing={
                      <View style={[styles.row, { gap: theme.space['1.5'] }]}>
                        {canAdmitWaiting && onAdmitWaiting ? (
                          <Button
                            testID={`meet-call-admit-${guest.id}`}
                            label={m.meetAdmit}
                            accessibilityLabel={`${m.meetAdmit} ${guest.name}`}
                            size="sm"
                            variant="primary"
                            disabled={locked}
                            onPress={() =>
                              runOnceAction(key, () => onAdmitWaiting(guest.id))
                            }
                          />
                        ) : null}
                        {canDeclineWaiting && onDeclineWaiting ? (
                          <Button
                            testID={`meet-call-decline-${guest.id}`}
                            label={m.meetDecline}
                            accessibilityLabel={`${m.meetDecline} ${guest.name}`}
                            size="sm"
                            variant="destructive"
                            disabled={locked}
                            onPress={() =>
                              runOnceAction(key, () =>
                                onDeclineWaiting(guest.id)
                              )
                            }
                          />
                        ) : null}
                      </View>
                    }
                  />
                );
              })}
            </Section>
          ) : null}

          {showApprovedSection ? (
            <Section title={m.meetApprovedParticipantsSection}>
              {approvedParticipants.map((person, index) => {
                const key = `forget:${person.id}`;
                const locked =
                  offline || actionLock.isLocked || submittedKeys.has(key);
                return (
                  <ListRow
                    key={person.id}
                    testID={`meet-call-approved-${person.id}`}
                    title={person.name}
                    subtitle={m.meetApprovedParticipant}
                    leadingIcon="checkmark-circle-outline"
                    divider={index < approvedParticipants.length - 1}
                    trailing={
                      onForgetApproval ? (
                        <Button
                          testID={`meet-call-forget-${person.id}`}
                          label={m.meetForgetApproval}
                          accessibilityLabel={`${m.meetForgetApproval} ${person.name}`}
                          size="sm"
                          variant="outline"
                          disabled={locked}
                          onPress={() =>
                            runOnceAction(key, () =>
                              onForgetApproval(person.id)
                            )
                          }
                        />
                      ) : null
                    }
                  />
                );
              })}
            </Section>
          ) : null}
        </View>
      </Sheet>

      <Sheet
        visible={selectedParticipant !== null && canModerateAny}
        onClose={() => {
          if (!actionLock.isLocked) setSelectedParticipantId(null);
        }}
        dismissDisabled={actionLock.isLocked}
        title={selectedParticipant?.name}
        closeLabel={m.commonClose}
        testID="meet-participant-moderation-sheet"
      >
        {selectedParticipant ? (
          <View>
            {canMuteParticipant && onMuteParticipant ? (
              <ListRow
                testID={`meet-moderate-mute-${selectedParticipant.id}`}
                title={m.meetMuteParticipant}
                accessibilityLabel={`${m.meetMuteParticipant}: ${selectedParticipant.name}`}
                leadingIcon="mic-off-outline"
                divider={canRemoveParticipant && Boolean(onRemoveParticipant)}
                disabled={
                  offline ||
                  actionLock.isLocked ||
                  submittedKeys.has(`mute:${selectedParticipant.id}`)
                }
                onPress={() =>
                  runOnceAction(
                    `mute:${selectedParticipant.id}`,
                    () => onMuteParticipant(selectedParticipant.id),
                    () => setSelectedParticipantId(null)
                  )
                }
              />
            ) : null}
            {canRemoveParticipant && onRemoveParticipant ? (
              <ListRow
                testID={`meet-moderate-remove-${selectedParticipant.id}`}
                title={m.meetRemoveParticipant}
                accessibilityLabel={`${m.meetRemoveParticipant}: ${selectedParticipant.name}`}
                leadingIcon="person-remove-outline"
                destructive
                disabled={
                  offline ||
                  actionLock.isLocked ||
                  submittedKeys.has(`remove:${selectedParticipant.id}`)
                }
                onPress={() =>
                  runOnceAction(
                    `remove:${selectedParticipant.id}`,
                    () => onRemoveParticipant(selectedParticipant.id),
                    () => setSelectedParticipantId(null)
                  )
                }
              />
            ) : null}
          </View>
        ) : null}
      </Sheet>
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
