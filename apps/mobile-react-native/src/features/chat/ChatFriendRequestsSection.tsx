import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  IconButton,
  ListRow,
  Section,
  Text,
  useTheme,
} from '../../ui';
import { formatPersonName } from './peopleSafety';
import type {
  ChatFriendRequestItem,
  ChatFriendRequestsData,
  ChatUserProfile,
} from './peopleTypes';

export interface ChatFriendRequestsSectionProps {
  locale: Locale;
  requests: ChatFriendRequestsData;
  busyRequestIds: ReadonlySet<string>;
  hasRespondCallback: boolean;
  hasRevokeCallback: boolean;
  onRespond: (
    request: ChatFriendRequestItem,
    decision: 'accepted' | 'declined'
  ) => void;
  onRevoke: (request: ChatFriendRequestItem) => void;
  onReportUser?: (user: ChatUserProfile) => void;
  onBlockUser?: (user: ChatUserProfile) => void;
}

export function ChatFriendRequestsSection({
  locale,
  requests,
  busyRequestIds,
  hasRespondCallback,
  hasRevokeCallback,
  onRespond,
  onRevoke,
  onReportUser,
  onBlockUser,
}: ChatFriendRequestsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const renderRequestTitle = (request: ChatFriendRequestItem) =>
    `${formatPersonName(request.requester, m.chatUnknownSender)} -> ${formatPersonName(request.recipient, m.chatUnknownSender)}`;

  const resolveRequesterProfile = (
    request: ChatFriendRequestItem
  ): ChatUserProfile | null => {
    const id = request.requesterUserId || request.requester.id;
    if (!id) return null;
    return {
      id,
      displayName: formatPersonName(request.requester, m.chatUnknownSender),
      avatarUrl: request.requester.avatarUrl,
      handle: request.requester.handle,
    };
  };

  return (
    <>
      {requests.incoming.length > 0 ? (
        <Section title={m.chatIncoming}>
          {requests.incoming.map((request, index) => {
            const busy = busyRequestIds.has(request.id);
            const requester = resolveRequesterProfile(request);
            return (
              <View
                key={request.id}
                style={[
                  styles.requestRow,
                  {
                    padding: theme.space['3'],
                    gap: theme.space['2'],
                    borderBottomWidth:
                      index < requests.incoming.length - 1
                        ? StyleSheet.hairlineWidth
                        : 0,
                    borderBottomColor: theme.colors.border,
                  },
                ]}
                testID={`chat-friend-incoming-${request.id}`}
              >
                <View style={styles.requestHeader}>
                  <Text variant="body" style={styles.flex}>
                    {renderRequestTitle(request)}
                  </Text>
                  {request.pendingSync ? (
                    <Badge label={m.offlineEditQueued} tone="gray" />
                  ) : null}
                </View>
                <View style={[styles.actionsWrap, { gap: theme.space['2'] }]}>
                  {requester && onReportUser ? (
                    <IconButton
                      icon="flag-outline"
                      accessibilityLabel={formatMessage(
                        m.chatSafetyReportUser,
                        { name: requester.displayName }
                      )}
                      disabled={busy}
                      onPress={() => onReportUser(requester)}
                      testID={`chat-friend-report-${request.id}`}
                    />
                  ) : null}
                  {requester && onBlockUser ? (
                    <IconButton
                      icon="ban-outline"
                      variant="destructive"
                      accessibilityLabel={formatMessage(m.chatSafetyBlockUser, {
                        name: requester.displayName,
                      })}
                      disabled={busy}
                      onPress={() => onBlockUser(requester)}
                      testID={`chat-friend-block-${request.id}`}
                    />
                  ) : null}
                  <Button
                    label={m.chatAccept}
                    variant="primary"
                    size="sm"
                    loading={busy}
                    disabled={busy || !hasRespondCallback}
                    onPress={() => onRespond(request, 'accepted')}
                    testID={`chat-friend-accept-${request.id}`}
                  />
                  <Button
                    label={m.chatDecline}
                    variant="outline"
                    size="sm"
                    disabled={busy || !hasRespondCallback}
                    onPress={() => onRespond(request, 'declined')}
                    testID={`chat-friend-decline-${request.id}`}
                  />
                </View>
              </View>
            );
          })}
        </Section>
      ) : null}

      {requests.outgoing.length > 0 ? (
        <Section title={m.chatOutgoing}>
          {requests.outgoing.map((request, index) => {
            const busy = busyRequestIds.has(request.id);
            return (
              <ListRow
                key={request.id}
                title={renderRequestTitle(request)}
                subtitle={request.pendingSync ? m.offlineEditQueued : undefined}
                trailing={
                  <Button
                    label={m.commonCancel}
                    variant="outline"
                    size="sm"
                    loading={busy}
                    disabled={busy || !hasRevokeCallback}
                    onPress={() => onRevoke(request)}
                    testID={`chat-friend-revoke-${request.id}`}
                  />
                }
                divider={index < requests.outgoing.length - 1}
                testID={`chat-friend-outgoing-${request.id}`}
              />
            );
          })}
        </Section>
      ) : null}

      {requests.accepted.length > 0 ? (
        <Section title={m.chatAccepted}>
          {requests.accepted.map((request, index) => (
            <ListRow
              key={request.id}
              title={renderRequestTitle(request)}
              subtitle={request.pendingSync ? m.offlineEditQueued : undefined}
              divider={index < requests.accepted.length - 1}
              testID={`chat-friend-accepted-${request.id}`}
            />
          ))}
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  requestRow: {
    width: '100%',
  },
  requestHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  actionsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
