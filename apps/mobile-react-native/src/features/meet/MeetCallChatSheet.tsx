import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  Sheet,
  Tabs,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
} from '../../ui';
import {
  getNonAdmittedMessageKey,
  MEET_CHAT_MAX_LENGTH,
  parseSafeMeetChatLink,
} from './callHelpers';
import type {
  MeetCallAdmission,
  MeetCallChatMessage,
  MeetMiraReviewDecisionPayload,
  MeetMiraReviewItem,
  MeetPersonalChatTurn,
} from './callTypes';
import { MeetCallMessageBody } from './MeetCallMessageBody';
import { MeetCallMiraReviewCard } from './MeetCallMiraReviewCard';
import { MeetCallPersonalChatPanel } from './MeetCallPersonalChatPanel';

type MeetChatTab = 'everyone' | 'private';

export interface MeetCallChatSheetProps {
  scopeKey: string;
  admission: MeetCallAdmission;
  visible: boolean;
  onClose: () => void;
  messages: readonly MeetCallChatMessage[];
  miraReviews?: readonly MeetMiraReviewItem[];
  miraThinking?: boolean;
  miraError?: 'consent' | 'reviews_failed' | 'generation_failed' | null;
  miraRetryMessageId?: string | null;
  personalTurns?: readonly MeetPersonalChatTurn[];
  personalPending?: boolean;
  personalError?: 'consent' | 'request_failed' | null;
  offline?: boolean;
  locale?: Locale;
  onSendMessage?: (body: string) => void | Promise<void>;
  onRetryMira?: (messageId: string | null) => void | Promise<void>;
  onDecideMiraReview?: (
    payload: MeetMiraReviewDecisionPayload
  ) => void | Promise<void>;
  onAskPersonalMira?: (question: string) => void | Promise<void>;
  onOpenLink?: (url: string) => void;
}

export function MeetCallChatSheet({
  scopeKey,
  admission,
  visible,
  onClose,
  messages,
  miraReviews = [],
  miraThinking = false,
  miraError = null,
  miraRetryMessageId = null,
  personalTurns = [],
  personalPending = false,
  personalError = null,
  offline = false,
  locale = 'en',
  onSendMessage,
  onRetryMira,
  onDecideMiraReview,
  onAskPersonalMira,
  onOpenLink,
}: MeetCallChatSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [activeTab, setActiveTab] = useState<MeetChatTab>('everyone');
  const [roomDraft, setRoomDraft] = useState('');
  const [privateDraft, setPrivateDraft] = useState('');
  const [roomError, setRoomError] = useState<string | null>(null);
  const [privateActionError, setPrivateActionError] = useState<string | null>(
    null
  );
  const [shareDraft, setShareDraft] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [pendingLink, setPendingLink] = useState<{
    href: string;
    host: string;
  } | null>(null);

  const epochRef = useRef(0);
  const sendEpochRef = useRef(0);
  const askEpochRef = useRef(0);
  const shareEpochRef = useRef(0);
  const retryMiraEpochRef = useRef(0);

  const sendLock = useSubmitLock({
    onError: () => {
      if (sendEpochRef.current === epochRef.current) {
        setRoomError(m.commonSomethingWentWrong);
      }
    },
  });

  const retryMiraLock = useSubmitLock({
    onError: () => {
      if (retryMiraEpochRef.current === epochRef.current) {
        setRoomError(m.commonSomethingWentWrong);
      }
    },
  });

  const askLock = useSubmitLock({
    locked: personalPending,
    onError: () => {
      if (askEpochRef.current === epochRef.current) {
        setPrivateActionError(m.meetPrivateRequestFailed);
      }
    },
  });

  const shareLock = useSubmitLock({
    onError: () => {
      if (shareEpochRef.current === epochRef.current) {
        setShareError(m.commonSomethingWentWrong);
      }
    },
  });

  const resetAll = () => {
    epochRef.current += 1;
    setActiveTab('everyone');
    setRoomDraft('');
    setPrivateDraft('');
    setRoomError(null);
    setPrivateActionError(null);
    setShareDraft(null);
    setShareError(null);
    setConfirmDiscardOpen(false);
    setPendingLink(null);
  };

  useEffect(() => {
    resetAll();
  }, [scopeKey]);

  useEffect(() => {
    if (admission !== 'admitted') {
      resetAll();
    }
  }, [admission]);

  const isAdmitted = admission === 'admitted';

  const handleSendRoom = () => {
    if (!isAdmitted || !onSendMessage || sendLock.isLocked || offline) return;
    const trimmed = roomDraft.trim();
    if (trimmed.length === 0) return;

    const epoch = epochRef.current;
    sendEpochRef.current = epoch;
    setRoomError(null);

    sendLock.run(async () => {
      await onSendMessage(trimmed);
      if (epochRef.current === epoch) {
        setRoomDraft('');
      }
    });
  };

  const handleAskPersonal = () => {
    if (!isAdmitted || !onAskPersonalMira || askLock.isLocked || offline) {
      return;
    }
    const trimmed = privateDraft.trim();
    if (trimmed.length === 0) return;

    const epoch = epochRef.current;
    askEpochRef.current = epoch;
    setPrivateActionError(null);

    askLock.run(async () => {
      await onAskPersonalMira(trimmed);
      if (epochRef.current === epoch) {
        setPrivateDraft('');
      }
    });
  };

  const handleConfirmShare = () => {
    if (
      !isAdmitted ||
      !onSendMessage ||
      shareDraft === null ||
      shareLock.isLocked ||
      offline
    ) {
      return;
    }
    const trimmed = shareDraft.trim();
    if (trimmed.length === 0) return;

    const epoch = epochRef.current;
    shareEpochRef.current = epoch;
    setShareError(null);

    shareLock.run(async () => {
      await onSendMessage(trimmed);
      if (epochRef.current === epoch) {
        setShareDraft(null);
      }
    });
  };

  const handleRequestOpenLink = (link: { href: string; host: string }) => {
    if (!isAdmitted || !onOpenLink) return;
    const verified = parseSafeMeetChatLink(link.href);
    if (!verified) return;
    setPendingLink({ href: verified.href, host: verified.host });
  };

  const handleRetryMiraPress = () => {
    if (!isAdmitted || !onRetryMira || retryMiraLock.isLocked || offline) {
      return;
    }
    const epoch = epochRef.current;
    retryMiraEpochRef.current = epoch;
    setRoomError(null);
    retryMiraLock.run(() => onRetryMira(miraRetryMessageId));
  };

  const hasUnsavedDraft =
    roomDraft.trim().length > 0 || privateDraft.trim().length > 0;

  const handleRequestClose = () => {
    if (sendLock.isLocked || shareLock.isLocked) return;
    if (hasUnsavedDraft) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleConfirmDiscard = () => {
    setConfirmDiscardOpen(false);
    setRoomDraft('');
    setPrivateDraft('');
    onClose();
  };

  if (!isAdmitted) {
    const messageKey = getNonAdmittedMessageKey(admission);
    return (
      <Sheet
        visible={visible}
        onClose={onClose}
        title={m.meetChat}
        closeLabel={m.commonClose}
        testID="meet-chat-sheet"
      >
        <EmptyState
          testID="meet-chat-gated-state"
          icon={
            admission === 'waiting' ? 'time-outline' : 'lock-closed-outline'
          }
          title={m[messageKey]}
        />
      </Sheet>
    );
  }

  const resolvedMiraError =
    miraError === 'consent'
      ? m.meetMiraConsentBlocked
      : miraError === 'reviews_failed'
        ? m.meetMiraReviewFailed
        : miraError === 'generation_failed'
          ? m.meetMiraReplyFailed
          : null;

  const resolvedPersonalError =
    privateActionError ??
    (personalError === 'consent'
      ? m.meetMiraConsentBlocked
      : personalError === 'request_failed'
        ? m.meetPrivateRequestFailed
        : null);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={sendLock.isLocked || shareLock.isLocked}
        title={m.meetChat}
        closeLabel={m.commonClose}
        scrollable={false}
        testID="meet-chat-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          <Tabs<MeetChatTab>
            testID="meet-chat-tabs"
            value={activeTab}
            onChange={setActiveTab}
            items={[
              { key: 'everyone', label: m.meetEveryone },
              { key: 'private', label: m.meetPrivateMira },
            ]}
          />

          {activeTab === 'everyone' ? (
            <View style={{ gap: theme.space['3'] }}>
              {roomError ? (
                <Banner
                  testID="meet-room-chat-error"
                  tone="error"
                  title={roomError}
                />
              ) : null}

              <ScrollView
                style={styles.messageList}
                contentContainerStyle={{ gap: theme.space['2'] }}
              >
                {messages.length === 0 && miraReviews.length === 0 ? (
                  <Text variant="body-sm" tone="muted">
                    {m.meetChatEmpty}
                  </Text>
                ) : null}

                {messages.map((msg) => (
                  <Card key={msg.id} testID={`meet-chat-msg-${msg.id}`}>
                    <View style={{ gap: theme.space['1'] }}>
                      <Text variant="ui-sm">{msg.displayName}</Text>
                      <MeetCallMessageBody
                        body={msg.body}
                        locale={locale}
                        onRequestOpenLink={
                          onOpenLink ? handleRequestOpenLink : undefined
                        }
                        testID={`meet-chat-msg-body-${msg.id}`}
                      />
                    </View>
                  </Card>
                ))}

                {miraReviews.length > 0 ? (
                  <View style={{ gap: theme.space['2'] }}>
                    <Text variant="ui-sm">{m.meetMiraReviews}</Text>
                    <Text variant="small" tone="muted">
                      {m.meetMiraReviewsHint}
                    </Text>
                    {miraReviews.map((review) => (
                      <MeetCallMiraReviewCard
                        key={`${review.id}:${review.revision}`}
                        scopeKey={scopeKey}
                        admission={admission}
                        review={review}
                        offline={offline}
                        locale={locale}
                        onDecide={onDecideMiraReview}
                        onRequestOpenLink={
                          onOpenLink ? handleRequestOpenLink : undefined
                        }
                      />
                    ))}
                  </View>
                ) : null}
              </ScrollView>

              {miraThinking ? (
                <View style={[styles.row, { gap: theme.space['2'] }]}>
                  <ActivityIndicator
                    size="small"
                    color={theme.colors.primary}
                  />
                  <Text variant="small" tone="muted">
                    {m.meetMiraThinking}
                  </Text>
                </View>
              ) : null}

              {resolvedMiraError ? (
                <Banner
                  testID="meet-mira-chat-error"
                  tone="error"
                  title={resolvedMiraError}
                  actionLabel={
                    onRetryMira
                      ? miraRetryMessageId
                        ? m.meetMiraRetry
                        : m.meetMiraReviewRefresh
                      : undefined
                  }
                  onAction={
                    onRetryMira && !retryMiraLock.isLocked && !offline
                      ? handleRetryMiraPress
                      : undefined
                  }
                />
              ) : null}

              <View style={[styles.composerRow, { gap: theme.space['2'] }]}>
                <View style={styles.flex}>
                  <TextField
                    testID="meet-room-chat-input"
                    value={roomDraft}
                    onChangeText={setRoomDraft}
                    placeholder={m.meetMessageHint}
                    maxLength={MEET_CHAT_MAX_LENGTH}
                    editable={
                      !sendLock.isLocked && !offline && Boolean(onSendMessage)
                    }
                    returnKeyType="send"
                    onSubmitEditing={handleSendRoom}
                  />
                </View>
                <IconButton
                  testID="meet-room-chat-send"
                  icon="send-outline"
                  variant="primary"
                  accessibilityLabel={m.meetSend}
                  disabled={
                    !onSendMessage ||
                    sendLock.isLocked ||
                    offline ||
                    roomDraft.trim().length === 0
                  }
                  onPress={handleSendRoom}
                />
              </View>
            </View>
          ) : (
            <MeetCallPersonalChatPanel
              admission={admission}
              locale={locale}
              turns={personalTurns}
              draft={privateDraft}
              onChangeDraft={setPrivateDraft}
              pending={askLock.isLocked}
              errorText={resolvedPersonalError}
              offline={offline}
              canAsk={Boolean(onAskPersonalMira)}
              canShareToRoom={Boolean(onSendMessage)}
              onAsk={handleAskPersonal}
              onRequestShare={(initialText) => {
                setShareError(null);
                setShareDraft(initialText);
              }}
              onRequestOpenLink={onOpenLink ? handleRequestOpenLink : undefined}
            />
          )}
        </View>
      </Sheet>

      <Dialog
        visible={pendingLink !== null}
        testID="meet-chat-link-dialog"
        title={m.meetOpenLink}
        description={
          pendingLink
            ? formatMessage(
                m.meetLinkHostLabel,
                { host: pendingLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.meetOpenLink}
        cancelLabel={m.commonCancel}
        onConfirm={() => {
          const target = pendingLink;
          setPendingLink(null);
          if (target && isAdmitted) {
            const verified = parseSafeMeetChatLink(target.href);
            if (verified) onOpenLink?.(verified.href);
          }
        }}
        onCancel={() => setPendingLink(null)}
      >
        {pendingLink ? (
          <Text variant="body-sm" selectable>
            {pendingLink.href}
          </Text>
        ) : null}
      </Dialog>

      <Dialog
        visible={shareDraft !== null}
        testID="meet-share-draft-dialog"
        title={m.meetShareWithEveryone}
        description={m.meetShareHint}
        confirmLabel={m.meetShareConfirm}
        cancelLabel={m.commonCancel}
        confirmLoading={shareLock.isLocked}
        onConfirm={handleConfirmShare}
        onCancel={() => {
          if (!shareLock.isLocked) {
            setShareDraft(null);
            setShareError(null);
          }
        }}
      >
        <View style={{ gap: theme.space['2'] }}>
          {shareError ? (
            <Banner
              testID="meet-share-draft-error"
              tone="error"
              title={shareError}
            />
          ) : null}
          <TextArea
            testID="meet-share-draft-input"
            value={shareDraft ?? ''}
            onChangeText={setShareDraft}
            placeholder={m.inputPlaceholderSharedMessage}
            maxLength={MEET_CHAT_MAX_LENGTH}
            editable={!shareLock.isLocked}
          />
        </View>
      </Dialog>
      <Dialog
        visible={confirmDiscardOpen}
        testID="meet-chat-discard-dialog"
        title={m.guestDiscard}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={handleConfirmDiscard}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end' },
  messageList: { maxHeight: 280 },
});
