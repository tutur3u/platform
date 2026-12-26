import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  resolveLiveErrorMessage,
  type AssistantLiveConnectionStatus,
  type AssistantLivePlatform,
} from './callTypes';
import type {
  AssistantLiveCompletedTurn,
  AssistantLiveHistoryMessage,
  AssistantLiveSurfaceState,
  AssistantLiveTranscriptEntry,
  AssistantLiveTranscriptPart,
  SafeToolLink,
} from './callChatTypes';
import { resolveSafeToolUrl } from './toolUrl';

const URL_CANDIDATE_PATTERN = /https?:\/\/[^\s<>()[\]"'`]+/gi;
const TRAILING_PUNCTUATION_PATTERN = /[.,;:!?)]+$/;
const MAX_TOOL_SUMMARY_LENGTH = 400;

export function isLiveConnectionBusy(
  status: AssistantLiveConnectionStatus
): boolean {
  return (
    status === 'preparing' ||
    status === 'connecting' ||
    status === 'reconnecting'
  );
}

export interface LiveTranscriptScopeInput {
  readonly scopeKey: string;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
  readonly chatScopeKey: string | null;
  readonly chatConversationId: string | null;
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
}

function nonEmptyOwner(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function ownerMatches(
  active: string | null | undefined,
  source: string | null | undefined
): boolean {
  const a = nonEmptyOwner(active);
  const b = nonEmptyOwner(source);
  return a !== null && b !== null && a === b;
}

function callOwnerMatches(
  activeCallId: string | null | undefined,
  liveCallId: string | null | undefined
): boolean {
  const activeEmpty = activeCallId === undefined || activeCallId === null;
  const sourceEmpty = liveCallId === undefined || liveCallId === null;
  if (activeEmpty && sourceEmpty) {
    return true;
  }
  return ownerMatches(activeCallId, liveCallId);
}

function itemMatchesScope(
  activeScopeKey: string,
  activeConversationId: string | null | undefined,
  itemScopeKey: string | null | undefined,
  itemConversationId: string | null | undefined,
  activeCallId?: string | null,
  itemCallId?: string | null
): boolean {
  if (itemScopeKey !== undefined) {
    if (!ownerMatches(activeScopeKey, itemScopeKey)) return false;
  }
  if (itemConversationId !== undefined) {
    if (!ownerMatches(activeConversationId, itemConversationId)) return false;
  }
  if (itemCallId !== undefined) {
    if (!ownerMatches(activeCallId, itemCallId)) return false;
  }
  return true;
}

export function hasLiveDraftContent(input: {
  readonly userDraft?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantDraft?: string | null;
  readonly assistantTranscript?: string | null;
  readonly assistantParts?: readonly AssistantLiveTranscriptPart[];
}): boolean {
  return (
    (input.userDraft?.trim().length ?? 0) > 0 ||
    (input.userTranscript?.trim().length ?? 0) > 0 ||
    (input.assistantDraft?.trim().length ?? 0) > 0 ||
    (input.assistantTranscript?.trim().length ?? 0) > 0 ||
    (input.assistantParts?.length ?? 0) > 0
  );
}

function getScopedHistory(
  input: LiveTranscriptScopeInput
): readonly AssistantLiveHistoryMessage[] {
  if (
    !ownerMatches(input.scopeKey, input.chatScopeKey) ||
    !ownerMatches(input.conversationId, input.chatConversationId)
  ) {
    return [];
  }
  const messages = input.historyMessages ?? [];
  return messages.filter((msg) =>
    itemMatchesScope(
      input.scopeKey,
      input.conversationId,
      msg.scopeKey,
      msg.conversationId
    )
  );
}

export function getScopedCompletedTurns(
  input: LiveTranscriptScopeInput
): readonly AssistantLiveCompletedTurn[] {
  if (
    !ownerMatches(input.scopeKey, input.liveScopeKey) ||
    !ownerMatches(input.conversationId, input.liveConversationId) ||
    !callOwnerMatches(input.callId, input.liveCallId)
  ) {
    return [];
  }
  const turns = input.completedTurns ?? [];
  return turns.filter((turn) =>
    itemMatchesScope(
      input.scopeKey,
      input.conversationId,
      turn.scopeKey,
      turn.conversationId,
      input.callId,
      turn.callId
    )
  );
}

function isLiveDraftInScope(input: LiveTranscriptScopeInput): boolean {
  if (
    !ownerMatches(input.scopeKey, input.liveScopeKey) ||
    !ownerMatches(input.conversationId, input.liveConversationId) ||
    !callOwnerMatches(input.callId, input.liveCallId)
  ) {
    return false;
  }
  return true;
}

/**
 * Matches Flutter `_LiveTranscript.hasContent` with strict account+workspace
 * (`scopeKey`), conversation, and call fencing so content from another scope
 * is never counted or shown.
 */
export function hasLiveTranscriptContent(
  input: LiveTranscriptScopeInput
): boolean {
  if (getScopedHistory(input).length > 0) return true;
  if (getScopedCompletedTurns(input).length > 0) return true;
  if (isLiveDraftInScope(input) && hasLiveDraftContent(input)) return true;
  return false;
}

function resolveTurnOrderTime(
  liveTurnId: string | null,
  createdAtMs: number | null | undefined
): number {
  if (liveTurnId && liveTurnId.startsWith('live-')) {
    const parsed = Number.parseInt(liveTurnId.slice(5), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return typeof createdAtMs === 'number' && Number.isFinite(createdAtMs)
    ? createdAtMs
    : 0;
}

function extractPlainTextFromParts(
  parts: readonly AssistantLiveTranscriptPart[] | undefined,
  fallbackText: string | null | undefined
): string {
  const fromParts = (parts ?? [])
    .filter((part) => part.type === 'text' && typeof part.text === 'string')
    .map((part) => part.text ?? '')
    .filter((text) => text.length > 0)
    .join('\n\n');
  if (fromParts.length > 0) return fromParts;
  return fallbackText ?? '';
}

/**
 * Matches Flutter `AssistantLiveTranscriptSection` merging and ordering:
 * - Enforces account+workspace, conversation, and call isolation.
 * - Deduplicates saved history sides against pending completed Live turns.
 * - Orders by captured `liveTurnId` sequence before retry timestamps, placing
 *   `user` before `assistant` for the same turn.
 * - Appends scoped user and assistant drafts last.
 */
export function mergeLiveTranscriptEntries(
  input: LiveTranscriptScopeInput
): readonly AssistantLiveTranscriptEntry[] {
  const history = getScopedHistory(input);
  const completedTurns = getScopedCompletedTurns(input);
  const entries: AssistantLiveTranscriptEntry[] = [];
  const savedSides = new Set<string>();

  for (const message of history) {
    const turnId = message.liveTurnId ?? null;
    if (turnId) {
      savedSides.add(`${turnId}:${message.role}`);
    }
    const parts = message.parts ?? [];
    entries.push({
      key: `${input.scopeKey}:${input.conversationId ?? ''}:${turnId ?? message.id}:${message.role}`,
      id: message.id,
      liveTurnId: turnId,
      role: message.role,
      text: extractPlainTextFromParts(parts, message.text),
      transcript: '',
      parts: message.role === 'user' ? [] : parts,
      attachments: message.attachments ?? [],
      createdAtMs: resolveTurnOrderTime(turnId, message.createdAtMs),
      createdAtLabel:
        message.role === 'user' ? (message.createdAtLabel ?? null) : null,
      isDraft: false,
    });
  }

  for (const turn of completedTurns) {
    const userText =
      (turn.userText ?? '').length > 0
        ? (turn.userText ?? '')
        : (turn.userTranscript ?? '');
    if (userText.length > 0 && !savedSides.has(`${turn.id}:user`)) {
      entries.push({
        key: `${input.scopeKey}:${input.conversationId ?? ''}:${turn.id}:user`,
        id: `${turn.id}:user`,
        liveTurnId: turn.id,
        role: 'user',
        text: userText,
        transcript: '',
        parts: [],
        attachments: [],
        createdAtMs: resolveTurnOrderTime(turn.id, turn.createdAtMs),
        createdAtLabel: turn.createdAtLabel ?? null,
        isDraft: false,
      });
    }

    const turnParts = turn.parts ?? [];
    const assistantText =
      (turn.assistantText ?? '').length > 0
        ? (turn.assistantText ?? '')
        : (turn.assistantTranscript ?? '');
    if (
      !savedSides.has(`${turn.id}:assistant`) &&
      (assistantText.length > 0 || turnParts.length > 0)
    ) {
      const normalizedParts: readonly AssistantLiveTranscriptPart[] =
        turnParts.length > 0
          ? turnParts
          : [{ type: 'text', text: assistantText }];
      entries.push({
        key: `${input.scopeKey}:${input.conversationId ?? ''}:${turn.id}:assistant`,
        id: `${turn.id}:assistant`,
        liveTurnId: turn.id,
        role: 'assistant',
        text: extractPlainTextFromParts(normalizedParts, assistantText),
        transcript: '',
        parts: normalizedParts,
        attachments: [],
        createdAtMs: resolveTurnOrderTime(turn.id, turn.createdAtMs),
        createdAtLabel: null,
        isDraft: false,
      });
    }
  }

  const positions = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    const item = entries[i];
    if (item) positions.set(item.id, i);
  }

  entries.sort((left, right) => {
    const timeDiff = left.createdAtMs - right.createdAtMs;
    if (timeDiff !== 0) return timeDiff;
    if (
      left.liveTurnId !== null &&
      left.liveTurnId === right.liveTurnId &&
      left.role !== right.role
    ) {
      return left.role === 'user' ? -1 : 1;
    }
    return (positions.get(left.id) ?? 0) - (positions.get(right.id) ?? 0);
  });

  if (isLiveDraftInScope(input)) {
    const userDraft = input.userDraft ?? '';
    const userTranscript = input.userTranscript ?? '';
    if (userDraft.length > 0 || userTranscript.length > 0) {
      entries.push({
        key: `${input.scopeKey}:${input.conversationId ?? ''}:draft:user`,
        id: 'live-draft:user',
        liveTurnId: null,
        role: 'user',
        text: userDraft,
        transcript: userTranscript,
        parts: [],
        attachments: [],
        createdAtMs: Number.MAX_SAFE_INTEGER - 1,
        createdAtLabel: null,
        isDraft: true,
      });
    }

    const assistantDraft = input.assistantDraft ?? '';
    const assistantTranscript = input.assistantTranscript ?? '';
    const assistantParts = input.assistantParts ?? [];
    if (
      assistantDraft.length > 0 ||
      assistantTranscript.length > 0 ||
      assistantParts.length > 0
    ) {
      entries.push({
        key: `${input.scopeKey}:${input.conversationId ?? ''}:draft:assistant`,
        id: 'live-draft:assistant',
        liveTurnId: null,
        role: 'assistant',
        text: assistantDraft,
        transcript: assistantTranscript,
        parts: assistantParts,
        attachments: [],
        createdAtMs: Number.MAX_SAFE_INTEGER,
        createdAtLabel: null,
        isDraft: true,
      });
    }
  }

  return entries;
}

/**
 * Extracts only verified public HTTPS links from plain text using
 * `resolveSafeToolUrl`. HTTP, non-HTTP schemes, loopback, private IP, and
 * local network hosts are dropped.
 */
export function extractSafeLinksFromPlainText(
  text: string | null | undefined
): readonly SafeToolLink[] {
  if (!text) return [];
  const matches = text.match(URL_CANDIDATE_PATTERN);
  if (!matches) return [];

  const seen = new Set<string>();
  const links: SafeToolLink[] = [];
  for (const raw of matches) {
    const cleaned = raw.replace(TRAILING_PUNCTUATION_PATTERN, '');
    const safe = resolveSafeToolUrl(cleaned);
    if (!safe || seen.has(safe.href)) continue;
    seen.add(safe.href);
    links.push(safe);
  }
  return links;
}

export function extractSafeLinkFromToolOutput(
  output: unknown
): SafeToolLink | null {
  if (typeof output !== 'object' || output === null) return null;
  const record = output as Record<string, unknown>;
  const candidate =
    typeof record.url === 'string'
      ? record.url
      : typeof record.href === 'string'
        ? record.href
        : null;
  return candidate ? resolveSafeToolUrl(candidate) : null;
}

/** Formats arbitrary untrusted tool payloads as bounded plain text. */
export function formatPlainToolSummary(value: unknown): string {
  if (value === null || value === undefined) return '';
  let raw = '';
  if (typeof value === 'string') {
    raw = value.trim();
  } else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = '';
    }
  }
  if (raw.length === 0) return '';
  return raw.length > MAX_TOOL_SUMMARY_LENGTH
    ? `${raw.slice(0, MAX_TOOL_SUMMARY_LENGTH)}…`
    : raw;
}

/**
 * Matches Flutter `AssistantLiveStageCard._stageSummary` (`assistant_live_stage_card.dart:164-199`),
 * adding offline and ended/speaking awareness with bounded localized copy.
 */
export function resolveStageCardSummary(
  liveState: AssistantLiveSurfaceState,
  locale: Locale = 'en',
  options: {
    readonly offline?: boolean;
    readonly platform?: AssistantLivePlatform;
  } = {}
): string {
  const m = getMessages(locale);

  if (options.offline && liveState.status !== 'connected') {
    return m.assistantLiveFailureOffline;
  }
  if (liveState.error && liveState.error.length > 0) {
    return resolveLiveErrorMessage(liveState.error, locale, options.platform);
  }
  if (liveState.goAwayTimeLeft && liveState.goAwayTimeLeft.length > 0) {
    return formatMessage(
      m.assistantLiveReconnectBanner,
      { timeLeft: liveState.goAwayTimeLeft },
      locale
    );
  }
  if (
    liveState.microphonePermission === 'denied' ||
    liveState.cameraPermission === 'denied'
  ) {
    return m.assistantLivePermissionDenied;
  }

  switch (liveState.status) {
    case 'disconnected':
      return liveState.hasEnded
        ? m.assistantLiveCallEnded
        : m.assistantLiveDescriptionIdle;
    case 'preparing':
      return m.assistantLiveDescriptionPreparing;
    case 'connecting':
      return m.assistantLiveDescriptionConnecting;
    case 'connected':
      if (liveState.isAssistantSpeaking) {
        return m.assistantLiveStageAssistantSpeaking;
      }
      return liveState.isMicrophoneActive
        ? m.assistantLiveDescriptionListening
        : m.assistantLiveDescriptionReady;
    case 'reconnecting':
      return m.assistantLiveDescriptionReconnecting;
    case 'error':
      return m.assistantLiveDescriptionError;
  }
}
