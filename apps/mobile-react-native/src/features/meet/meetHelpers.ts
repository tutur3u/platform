import type { Locale } from '../../l10n';
import { parseTimestamp } from '../../logic/shared/timestamp';
import { parseHttpUrl } from '../../logic/shared/url';
import type { MeetDurationOption, MeetDurationValue } from './types';

export const MEET_DURATION_OPTIONS: readonly MeetDurationOption[] = [
  30, 60, 90, 120,
];

const MEET_ROOM_CODE_PATTERN = /^[a-z0-9-]{6,80}$/;

export function toMeetDurationValue(
  minutes: MeetDurationOption
): MeetDurationValue {
  switch (minutes) {
    case 30:
      return '30';
    case 60:
      return '60';
    case 90:
      return '90';
    case 120:
      return '120';
  }
}

export function parseMeetDurationValue(value: string): MeetDurationOption {
  switch (value) {
    case '30':
      return 30;
    case '60':
      return 60;
    case '90':
      return 90;
    case '120':
      return 120;
    default:
      return 60;
  }
}

/**
 * Builds an HTTPS meeting invitation URL strictly from the configured
 * `meetOrigin` and a validated room code. Never trusts server-supplied URLs.
 */
export function buildMeetInviteUrl(
  meetOrigin: string,
  roomCode: string | null | undefined
): string | null {
  if (typeof roomCode !== 'string') return null;
  const trimmedCode = roomCode.trim();
  if (!MEET_ROOM_CODE_PATTERN.test(trimmedCode)) return null;

  const parsedOrigin = parseHttpUrl(meetOrigin);
  if (!parsedOrigin || parsedOrigin.scheme !== 'https') return null;
  if (parsedOrigin.href.includes('?') || parsedOrigin.href.includes('#')) {
    return null;
  }

  const afterScheme = parsedOrigin.href.slice('https://'.length);
  const firstSlash = afterScheme.indexOf('/');
  if (firstSlash !== -1) {
    const pathSegments = afterScheme.slice(firstSlash + 1).split('/');
    for (const segment of pathSegments) {
      if (segment === '.' || segment === '..') return null;
    }
  }

  const normalizedOrigin = parsedOrigin.href.replace(/\/+$/, '');
  const candidate = `${normalizedOrigin}/r/${trimmedCode}?openInBrowser=1`;
  const verified = parseHttpUrl(candidate);
  if (!verified || verified.scheme !== 'https') return null;
  return verified.href;
}

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Formats an ISO timestamp into a localized local date and time string
 * matching Flutter's `DateFormat.yMMMd(locale).add_jm()`.
 */
export function formatMeetLocalDateTime(
  iso: string | null | undefined,
  locale: Locale
): string | null {
  const date = parseTimestamp(iso);
  if (!date) return null;

  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(date);
    } catch {
      // Fall through to deterministic local fallback.
    }
  }

  return `${date.getFullYear()}-${padTwo(date.getMonth() + 1)}-${padTwo(date.getDate())} ${padTwo(date.getHours())}:${padTwo(date.getMinutes())}`;
}

/** Computes the UTC ISO end time for a newly scheduled meeting. */
export function computeScheduleEndTimeIso(
  startDate: Date,
  durationMinutes: MeetDurationOption
): string {
  return new Date(startDate.getTime() + durationMinutes * 60_000).toISOString();
}
