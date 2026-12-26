import type { Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { parseHttpUrl } from '../../logic/shared/url';
import type {
  MeetCallAdmission,
  MeetCallReaction,
  MeetCallTextSegment,
  MeetCollaborationAction,
  MeetCollaborationBridgeRequest,
  MeetRoomTimerState,
  MeetRoomTimerUrgency,
  MeetWorkspaceTier,
} from './callTypes';

export const MEET_CALL_REACTIONS: readonly MeetCallReaction[] = [
  'like',
  'heart',
  'clap',
  'laugh',
  'wow',
  'celebrate',
];

export const MEET_CHAT_MAX_LENGTH = 2000;

export const MEET_TIMER_REVEAL_SECONDS = 3600;
export const MEET_TIMER_WARNING_SECONDS = 300;
export const MEET_TIMER_CRITICAL_SECONDS = 60;

export const MEET_COLLABORATION_MAX_FRAME_BYTES = 3_000_000;

export const MEET_COLLABORATION_ALLOWED_ACTIONS: readonly MeetCollaborationAction[] =
  [
    'room',
    'document',
    'programming',
    'readRun',
    'readTest',
    'select',
    'create',
    'run',
    'test',
    'checkpoint',
  ];

const COLLAB_ACTION_SET = new Set<string>(MEET_COLLABORATION_ALLOWED_ACTIONS);
const LOWERCASE_UUID_PATTERN =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const MIRA_MENTION_PATTERN =
  /(^|[\s([{"',:;!?])@(?:mira|ttr|tuturuuu)(?=$|[^a-zA-Z0-9_-])/im;
const CHAT_LINK_TOKEN_PATTERN = /(?:https:\/\/|mailto:)[^\s<>]+/gi;
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?', '"', "'"]);
const MAILTO_ADDRESS_PATTERN =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)$/;

function isPrivateOrLocalHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/\.+$/, '');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    const inner = host.slice(1, -1);
    if (
      inner === '::1' ||
      inner === '::' ||
      inner.startsWith('fc') ||
      inner.startsWith('fd') ||
      inner.startsWith('fe80') ||
      inner.startsWith('::ffff:127.') ||
      inner.startsWith('::ffff:10.') ||
      inner.startsWith('::ffff:192.168.') ||
      inner.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function parseSafeMeetChatLink(
  raw: string
): { href: string; host: string; scheme: 'https' | 'mailto' } | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[\u0000-\u0020\u007f]/.test(trimmed)) {
    return null;
  }
  if (trimmed.toLowerCase().startsWith('mailto:')) {
    const rest = trimmed.slice('mailto:'.length);
    const queryIdx = rest.indexOf('?');
    const address = queryIdx === -1 ? rest : rest.slice(0, queryIdx);
    const match = MAILTO_ADDRESS_PATTERN.exec(address);
    if (!match) return null;
    const domain = match[1]!.toLowerCase();
    if (isPrivateOrLocalHost(domain)) return null;
    return {
      href: `mailto:${rest}`,
      host: domain,
      scheme: 'mailto',
    };
  }
  const parsed = parseHttpUrl(trimmed);
  if (!parsed || parsed.scheme !== 'https') return null;
  if (isPrivateOrLocalHost(parsed.host)) return null;
  return {
    href: parsed.href,
    host: parsed.port !== null ? `${parsed.host}:${parsed.port}` : parsed.host,
    scheme: 'https',
  };
}

export type MeetNonAdmittedMessageKey =
  | 'meetWaitingForHost'
  | 'meetAccessDenied'
  | 'meetRemovedFromCall'
  | 'meetCallEnded';

/** Maps every non-admitted admission state to its single matching sentence key. */
export function getNonAdmittedMessageKey(
  admission: Exclude<MeetCallAdmission, 'admitted'>
): MeetNonAdmittedMessageKey {
  switch (admission) {
    case 'waiting':
      return 'meetWaitingForHost';
    case 'declined':
      return 'meetAccessDenied';
    case 'removed':
      return 'meetRemovedFromCall';
    case 'ended':
      return 'meetCallEnded';
  }
}

/** Matches Flutter's `MeetRoomAssistant.hasMention`. */
export function hasMeetRoomMiraMention(body: string): boolean {
  return MIRA_MENTION_PATTERN.test(body);
}

function trimTrailingLinkPunctuation(raw: string): {
  candidate: string;
  trailing: string;
} {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (!ch) break;
    if (TRAILING_PUNCTUATION.has(ch)) {
      end -= 1;
      continue;
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const open = ch === ')' ? '(' : ch === ']' ? '[' : '{';
      const slice = raw.slice(0, end);
      let openCount = 0;
      let closeCount = 0;
      for (let i = 0; i < slice.length; i += 1) {
        if (slice[i] === open) openCount += 1;
        else if (slice[i] === ch) closeCount += 1;
      }
      if (closeCount > openCount) {
        end -= 1;
        continue;
      }
    }
    break;
  }
  return { candidate: raw.slice(0, end), trailing: raw.slice(end) };
}

/**
 * Splits participant chat text into plain-text runs and checked `https` or
 * `mailto` links (`http`, private/local hosts, and all other schemes stay
 * inert plain text).
 */
export function parseChatTextSegments(
  body: string
): readonly MeetCallTextSegment[] {
  if (body.length === 0) return [];
  const segments: MeetCallTextSegment[] = [];
  let cursor = 0;
  CHAT_LINK_TOKEN_PATTERN.lastIndex = 0;

  let match = CHAT_LINK_TOKEN_PATTERN.exec(body);
  while (match !== null) {
    const start = match.index;
    const raw = match[0];
    const { candidate, trailing } = trimTrailingLinkPunctuation(raw);
    const parsed = parseSafeMeetChatLink(candidate);

    if (parsed) {
      if (start > cursor) {
        segments.push({ kind: 'text', text: body.slice(cursor, start) });
      }
      segments.push({
        kind: 'link',
        text: parsed.href,
        href: parsed.href,
        host: parsed.host,
        scheme: parsed.scheme,
      });
      cursor = start + candidate.length;
      if (trailing.length > 0) {
        segments.push({ kind: 'text', text: trailing });
        cursor += trailing.length;
      }
    }
    match = CHAT_LINK_TOKEN_PATTERN.exec(body);
  }

  if (cursor < body.length) {
    segments.push({ kind: 'text', text: body.slice(cursor) });
  }
  return segments;
}

export function normalizeMeetWorkspaceTier(
  raw: string | null | undefined
): MeetWorkspaceTier | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  switch (upper) {
    case 'FREE':
    case 'PLUS':
    case 'PRO':
    case 'MAX':
    case 'ULTRA':
    case 'ENTERPRISE':
      return upper;
    default:
      return null;
  }
}

export function shouldShowMeetUpgradeHint(
  tier: string | null | undefined
): boolean {
  return normalizeMeetWorkspaceTier(tier) === 'FREE';
}

export function resolveMeetRoomTimerState({
  expiresAtIso,
  startedAtIso,
  nowMs,
}: {
  expiresAtIso: string | null | undefined;
  startedAtIso?: string | null;
  nowMs?: number;
}): MeetRoomTimerState {
  const deadline = parseTimestamp(expiresAtIso);
  if (!deadline) {
    return {
      kind: 'unlimited',
      remainingMs: null,
      remainingSeconds: null,
      fraction: 1,
      urgency: 'normal',
      isTimerVisible: false,
    };
  }

  const currentMs = nowMs ?? Date.now();
  const startedDate = parseTimestamp(startedAtIso);
  const startedMs = startedDate ? startedDate.getTime() : currentMs;
  const remainingMs = Math.max(0, deadline.getTime() - currentMs);
  const remainingSeconds =
    remainingMs <= 0 ? 0 : Math.floor((remainingMs + 999) / 1000);
  const totalWindowMs = Math.max(1, deadline.getTime() - startedMs);

  if (remainingSeconds >= MEET_TIMER_REVEAL_SECONDS) {
    return {
      kind: 'hidden',
      remainingMs,
      remainingSeconds,
      fraction: Math.min(1, remainingMs / totalWindowMs),
      urgency: 'normal',
      isTimerVisible: false,
    };
  }

  const visibleWindowMs = Math.min(
    MEET_TIMER_REVEAL_SECONDS * 1000,
    totalWindowMs
  );
  const urgency: MeetRoomTimerUrgency =
    remainingSeconds <= MEET_TIMER_CRITICAL_SECONDS
      ? 'critical'
      : remainingSeconds <= MEET_TIMER_WARNING_SECONDS
        ? 'warning'
        : 'normal';

  return {
    kind: 'visible',
    remainingMs,
    remainingSeconds,
    fraction: Math.min(1, remainingMs / visibleWindowMs),
    urgency,
    isTimerVisible: true,
  };
}

export function formatMeetCountdownClock(remainingSeconds: number): string {
  const total = Math.max(0, Math.floor(remainingSeconds));
  const hours = Math.floor(total / 3600);
  const mins = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
  const secs = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${mins}:${secs}` : `${mins}:${secs}`;
}

export function formatMeetLimitDuration(
  seconds: number | null | undefined
): { unit: 'days' | 'hours' | 'minutes'; value: number } | null {
  if (
    typeof seconds !== 'number' ||
    !Number.isFinite(seconds) ||
    seconds <= 0
  ) {
    return null;
  }
  if (seconds >= 86400 && seconds % 86400 === 0) {
    return { unit: 'days', value: Math.floor(seconds / 86400) };
  }
  if (seconds >= 3600 && seconds % 3600 === 0) {
    return { unit: 'hours', value: Math.floor(seconds / 3600) };
  }
  return { unit: 'minutes', value: Math.max(1, Math.round(seconds / 60)) };
}

function getUtf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else bytes += 3;
  }
  return bytes;
}

function extractUrlParts(href: string): {
  origin: string;
  path: string;
  query: string;
} | null {
  const parsed = parseHttpUrl(href);
  if (!parsed) return null;
  const schemePrefix = `${parsed.scheme}://`;
  const withoutFragment = parsed.href.split('#')[0] ?? parsed.href;
  const queryIdx = withoutFragment.indexOf('?');
  const baseAndPath =
    queryIdx === -1 ? withoutFragment : withoutFragment.slice(0, queryIdx);
  const query = queryIdx === -1 ? '' : withoutFragment.slice(queryIdx + 1);
  const afterScheme = baseAndPath.slice(schemePrefix.length);
  const firstSlash = afterScheme.indexOf('/');
  const authority =
    firstSlash === -1 ? afterScheme : afterScheme.slice(0, firstSlash);
  const path = firstSlash === -1 ? '/' : afterScheme.slice(firstSlash);
  return {
    origin: `${parsed.scheme}://${authority.toLowerCase()}`,
    path,
    query,
  };
}

function getQueryParam(query: string, key: string): string | null {
  if (query.length === 0) return null;
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    const k = eq === -1 ? part : part.slice(0, eq);
    if (k !== key) continue;
    const rawValue = eq === -1 ? '' : part.slice(eq + 1);
    try {
      return decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Builds the HTTPS collaboration editor URL, matching
 * `MeetCollaborationPage` without allowing insecure schemes.
 */
export function buildMeetCollaborationUrl(
  editorBaseUrl: string,
  locale: Locale,
  meetingId: string,
  nonce: string
): string | null {
  const trimmedId = meetingId.trim();
  const trimmedNonce = nonce.trim();
  if (trimmedId.length === 0 || trimmedNonce.length === 0) return null;
  if (/[\s#?/]/.test(trimmedNonce)) return null;

  const parsedBase = parseHttpUrl(editorBaseUrl);
  if (!parsedBase || parsedBase.scheme !== 'https') return null;
  if (parsedBase.href.includes('?') || parsedBase.href.includes('#')) {
    return null;
  }

  const normalizedOrigin = `${parsedBase.scheme}://${parsedBase.host}${parsedBase.port ? `:${parsedBase.port}` : ''}`;
  const candidate = `${normalizedOrigin}/${locale}/native-collaboration?meetingId=${encodeURIComponent(trimmedId)}#${trimmedNonce}`;
  const verified = parseHttpUrl(candidate);
  if (!verified || verified.scheme !== 'https') return null;
  return verified.href;
}

/** Matches Flutter's `MeetCollaborationPolicy.allowsNavigationRequest`. */
export function allowsMeetCollaborationNavigation(
  editorUrl: string,
  candidateUrl: string | null | undefined,
  options: { isMainFrame: boolean }
): boolean {
  const editorParts = extractUrlParts(editorUrl);
  const candidateParsed = parseHttpUrl(candidateUrl);
  if (!editorParts || !candidateParsed) return false;

  if (!options.isMainFrame) {
    return candidateParsed.scheme === 'https';
  }

  if (candidateParsed.scheme !== 'https') return false;
  const candidateParts = extractUrlParts(candidateParsed.href);
  if (!candidateParts) return false;
  return (
    candidateParts.origin === editorParts.origin &&
    candidateParts.path === editorParts.path &&
    getQueryParam(candidateParts.query, 'meetingId') ===
      getQueryParam(editorParts.query, 'meetingId')
  );
}

/** Matches Flutter's `MeetCollaborationPolicy.authorize`. */
export function authorizeMeetCollaborationBridgeRequest({
  request,
  expectedNonce,
  editorUrl,
  currentUrl,
  admission,
}: {
  request: MeetCollaborationBridgeRequest;
  expectedNonce: string;
  editorUrl: string;
  currentUrl: string | null | undefined;
  admission: MeetCallAdmission;
}):
  | { ok: true; action: MeetCollaborationAction; payload: unknown }
  | { ok: false; reason: string } {
  if (admission !== 'admitted') {
    return { ok: false, reason: 'Room access denied' };
  }
  if (!expectedNonce || request.nonce !== expectedNonce) {
    return { ok: false, reason: 'Room access denied' };
  }
  if (
    !allowsMeetCollaborationNavigation(editorUrl, currentUrl, {
      isMainFrame: true,
    })
  ) {
    return { ok: false, reason: 'Invalid editor origin' };
  }
  if (!COLLAB_ACTION_SET.has(request.action)) {
    return { ok: false, reason: 'Unknown collaboration action' };
  }
  const action = request.action as MeetCollaborationAction;
  const payload = request.payload ?? null;

  let encodedPayload: string;
  try {
    encodedPayload = JSON.stringify(payload) ?? 'null';
  } catch {
    return { ok: false, reason: 'Invalid payload' };
  }
  if (getUtf8ByteLength(encodedPayload) > MEET_COLLABORATION_MAX_FRAME_BYTES) {
    return { ok: false, reason: 'Frame exceeds limit' };
  }

  if (action === 'readRun' || action === 'readTest') {
    const id =
      payload !== null &&
      typeof payload === 'object' &&
      'id' in payload &&
      typeof (payload as { id?: unknown }).id === 'string'
        ? (payload as { id: string }).id
        : null;
    if (!id || !LOWERCASE_UUID_PATTERN.test(id)) {
      return { ok: false, reason: 'Invalid resource' };
    }
  }

  return { ok: true, action, payload };
}
