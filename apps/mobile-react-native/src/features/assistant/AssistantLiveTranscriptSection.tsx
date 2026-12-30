import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  Dialog,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  AssistantLiveTranscriptParts,
  SafeLinkChipList,
} from './AssistantLiveTranscriptParts';
import {
  extractSafeLinksFromPlainText,
  getScopedCompletedTurns,
  mergeLiveTranscriptEntries,
} from './callChatTranscript';
import type {
  AssistantLiveCompletedTurn,
  AssistantLiveHistoryMessage,
  AssistantLiveOpenUrlHandler,
  AssistantLiveTranscriptPart,
  SafeToolLink,
} from './callChatTypes';
import { resolveSafeToolUrl } from './toolUrl';

export interface AssistantLiveTranscriptSectionProps {
  /** Required account + workspace key; changing it resets local UI and hides other scopes' content. */
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly screenStatus?: ScreenStatus;
  readonly assistantName?: string;
  readonly locale?: Locale;
  /** Whose chat the messages are, from the chat store itself; anything else is never shown. */
  readonly chatScopeKey: string | null;
  readonly chatConversationId: string | null;
  /** Whose call the turns and drafts are, from the Live store itself; anything else is never shown. */
  readonly liveScopeKey: string | null;
  readonly liveConversationId: string | null;
  readonly liveCallId?: string | null;
  readonly historyMessages?: readonly AssistantLiveHistoryMessage[];
  readonly completedTurns?: readonly AssistantLiveCompletedTurn[];
  readonly userDraft?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantDraft?: string | null;
  readonly assistantTranscript?: string | null;
  readonly assistantParts?: readonly AssistantLiveTranscriptPart[];
  /** Invoked only after a tap and confirmation showing the verified HTTPS host. */
  readonly onOpenUrl?: AssistantLiveOpenUrlHandler;
  readonly testID?: string;
}

/**
 * Scope- and conversation-fenced retained Live transcript section matching
 * Flutter `AssistantLiveTranscriptSection` (`assistant_live_transcript_section.dart`).
 * Renders every Mira reply, transcript, and tool result strictly as untrusted
 * plain data — never HTML, never instructions, and links open only via
 * confirmation showing the verified public HTTPS host.
 */
export function AssistantLiveTranscriptSection({
  scopeKey,
  conversationId = null,
  callId = null,
  screenStatus = 'ready',
  assistantName = 'Mira',
  locale = 'en',
  chatScopeKey,
  chatConversationId,
  liveScopeKey,
  liveConversationId,
  liveCallId,
  historyMessages = [],
  completedTurns = [],
  userDraft = null,
  userTranscript = null,
  assistantDraft = null,
  assistantTranscript = null,
  assistantParts = [],
  onOpenUrl,
  testID = 'live-transcript-section',
}: AssistantLiveTranscriptSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const resolvedName = assistantName.trim() || m.assistantLiveTitle;

  const [expandedReasoning, setExpandedReasoning] = useState<readonly string[]>(
    []
  );
  const [expandedTools, setExpandedTools] = useState<readonly string[]>([]);
  const [pendingLink, setPendingLink] = useState<SafeToolLink | null>(null);
  const epochRef = useRef(0);

  useEffect(() => {
    epochRef.current += 1;
    setExpandedReasoning([]);
    setExpandedTools([]);
    setPendingLink(null);
  }, [callId, conversationId, scopeKey]);

  useEffect(() => {
    if (screenStatus === 'no-permission') {
      setPendingLink(null);
    }
  }, [screenStatus]);

  const scopeInput = useMemo(
    () => ({
      scopeKey,
      conversationId,
      callId,
      chatScopeKey,
      chatConversationId,
      liveScopeKey,
      liveConversationId,
      liveCallId,
      historyMessages,
      completedTurns,
      userDraft,
      userTranscript,
      assistantDraft,
      assistantTranscript,
      assistantParts,
    }),
    [
      assistantDraft,
      assistantParts,
      assistantTranscript,
      callId,
      chatConversationId,
      chatScopeKey,
      completedTurns,
      conversationId,
      historyMessages,
      liveCallId,
      liveConversationId,
      liveScopeKey,
      scopeKey,
      userDraft,
      userTranscript,
    ]
  );

  const scopedPendingTurns = useMemo(
    () => getScopedCompletedTurns(scopeInput),
    [scopeInput]
  );

  const entries = useMemo(
    () => mergeLiveTranscriptEntries(scopeInput),
    [scopeInput]
  );

  if (screenStatus === 'no-permission') {
    return null;
  }

  if (entries.length === 0 && scopedPendingTurns.length === 0) {
    return null;
  }

  const toggleId = (
    setter: React.Dispatch<React.SetStateAction<readonly string[]>>,
    id: string
  ) => {
    setter((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const requestOpenLink = onOpenUrl
    ? (link: SafeToolLink) => {
        const verified = resolveSafeToolUrl(link.href);
        if (!verified) return;
        setPendingLink(verified);
      }
    : undefined;

  return (
    <View testID={testID} style={{ gap: theme.space['3'] }}>
      {scopedPendingTurns.length > 0 ? (
        <Text
          testID="live-transcript-pending"
          variant="small"
          tone="muted"
          accessibilityLiveRegion="polite"
        >
          {m.assistantLiveTranscriptPending}
        </Text>
      ) : null}

      {entries.map((entry) => {
        const isUser = entry.role === 'user';
        const label = entry.isDraft
          ? isUser
            ? m.assistantLiveDraftUser
            : m.assistantLiveDraftAssistant
          : isUser
            ? m.assistantYouLabel
            : resolvedName;

        const bodyText = entry.text.length > 0 ? entry.text : entry.transcript;
        const hasPrimary =
          entry.text.length > 0 || (!isUser && entry.parts.length > 0);
        const showSecondaryTranscript =
          hasPrimary &&
          entry.transcript.length > 0 &&
          entry.transcript !== entry.text;
        const plainLinks =
          !isUser && entry.parts.length === 0
            ? extractSafeLinksFromPlainText(`${entry.text} ${entry.transcript}`)
            : [];

        return (
          <Card
            key={entry.key}
            testID={`live-transcript-item-${entry.id}`}
            style={[
              isUser ? styles.userBubble : styles.assistantBubble,
              {
                backgroundColor: isUser
                  ? theme.colors.accent
                  : theme.colors.surface,
                gap: theme.space['1.5'],
              },
            ]}
          >
            <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
              <Text variant="label" tone="muted">
                {label}
              </Text>
              {entry.createdAtLabel ? (
                <Text variant="small" tone="muted">
                  {entry.createdAtLabel}
                </Text>
              ) : null}
            </View>

            {!isUser && entry.parts.length > 0 ? (
              <AssistantLiveTranscriptParts
                entry={entry}
                locale={locale}
                expandedReasoning={expandedReasoning}
                expandedTools={expandedTools}
                onToggleReasoning={(key) => toggleId(setExpandedReasoning, key)}
                onToggleTool={(key) => toggleId(setExpandedTools, key)}
                onRequestOpenLink={requestOpenLink}
              />
            ) : bodyText.length > 0 ? (
              <View style={{ gap: theme.space['1.5'] }}>
                <Text variant="body" selectable>
                  {bodyText}
                </Text>
                <SafeLinkChipList
                  links={plainLinks}
                  prefix={`live-transcript-link-${entry.id}`}
                  locale={locale}
                  onRequestOpen={requestOpenLink}
                />
              </View>
            ) : null}

            {showSecondaryTranscript ? (
              <Text variant="body-sm" tone="muted" selectable>
                {entry.transcript}
              </Text>
            ) : null}

            {entry.attachments.length > 0 ? (
              <View style={[styles.attachmentRow, { gap: theme.space['1.5'] }]}>
                {entry.attachments.map((att) => (
                  <Badge
                    key={`${entry.key}-att-${att.id}`}
                    label={att.name}
                    tone="neutral"
                  />
                ))}
              </View>
            ) : null}
          </Card>
        );
      })}

      <Dialog
        testID="assistant-live-transcript-link-dialog"
        visible={pendingLink !== null}
        title={m.assistantToolLinkConfirmTitle}
        description={
          pendingLink
            ? formatMessage(
                m.assistantToolLinkConfirmDescription,
                { host: pendingLink.host },
                locale
              )
            : undefined
        }
        confirmLabel={m.commonOpen}
        cancelLabel={m.commonCancel}
        onConfirm={() => {
          const target = pendingLink;
          const capturedEpoch = epochRef.current;
          setPendingLink(null);
          if (!target || !onOpenUrl) return;
          const verified = resolveSafeToolUrl(target.href);
          if (!verified || epochRef.current !== capturedEpoch) return;
          void Promise.resolve(onOpenUrl(verified.href, verified.host)).catch(
            () => undefined
          );
        }}
        onCancel={() => setPendingLink(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  attachmentRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '90%',
  },
  assistantBubble: {
    alignSelf: 'stretch',
  },
});
