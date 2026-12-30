import { formatMessage, getMessages, type Locale } from '../../l10n';
import { foldSearchText } from '../../logic/shared/searchText';
import { getZonedParts, parseTimestamp } from '../../logic/shared/zonedTime';
import type {
  TimezoneChoice,
  TimezoneRateLimitDiagnostics,
  TimezoneSettingsState,
} from './restTypes';

const CITY_ALIASES: Readonly<Record<string, string>> = {
  'Africa/Asmera': 'Asmara',
  'America/Coral_Harbour': 'Atikokan',
  'America/Godthab': 'Nuuk',
  'America/Santa_Isabel': 'Tijuana',
  'Asia/Calcutta': 'Kolkata',
  'Asia/Ho_Chi_Minh': 'Ho Chi Minh City',
  'Asia/Katmandu': 'Kathmandu',
  'Asia/Rangoon': 'Yangon',
  'Asia/Saigon': 'Ho Chi Minh City',
  'Atlantic/Faeroe': 'Faroe',
  CST6CDT: 'Central Time',
  EST5EDT: 'Eastern Time',
  'Europe/Kiev': 'Kyiv',
  MST7MDT: 'Mountain Time',
  PST8PDT: 'Pacific Time',
  'Pacific/Enderbury': 'Kanton',
  'Pacific/Ponape': 'Pohnpei',
  'Pacific/Truk': 'Chuuk',
};

const STANDARD_ZONES = new Set(['UTC', 'Etc/UTC', 'Etc/GMT', 'GMT']);

export function resolveEffectiveTimezone(
  state: Pick<TimezoneSettingsState, 'personal' | 'workspace' | 'device'>
): string {
  if (state.personal && state.personal !== 'auto') {
    return state.personal;
  }
  if (state.workspace && state.workspace !== 'auto') {
    return state.workspace;
  }
  return state.device;
}

export function parseRetryAtMs(
  retryAt: string | Date | null | undefined
): number | null {
  if (retryAt === null || retryAt === undefined) return null;
  if (retryAt instanceof Date) {
    const ms = retryAt.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = parseTimestamp(retryAt);
  return parsed ? parsed.getTime() : null;
}

/**
 * Computes the UTC offset in minutes for an IANA timezone at `at` (defaults to today)
 * using the shared `getZonedParts` wall-clock resolution in `APP/src/logic/shared/zonedTime.ts`.
 */
export function getTimezoneOffsetMinutes(
  zone: string,
  at: Date = new Date()
): number | null {
  const trimmed = zone.trim();
  if (trimmed.length === 0) return null;
  if (STANDARD_ZONES.has(trimmed)) return 0;

  const utcSecondMs = Math.floor(at.getTime() / 1000) * 1000;
  try {
    const parts = getZonedParts(new Date(utcSecondMs), trimmed);
    const observedMs = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    return Math.round((observedMs - utcSecondMs) / 60_000);
  } catch {
    return null;
  }
}

/**
 * Formats a UTC offset in minutes as "GMT+7", "GMT−3:30", or "GMT".
 * `ascii` uses "-" and lower case for search keys; `padded` renders "+07:00".
 */
export function formatGmtOffset(
  offsetMinutes: number | null,
  options: { readonly ascii?: boolean; readonly padded?: boolean } = {}
): string {
  if (offsetMinutes === null) return '';
  const { ascii = false, padded = false } = options;
  const prefix = ascii ? 'gmt' : 'GMT';
  if (offsetMinutes === 0 && !padded) return prefix;

  const sign = offsetMinutes < 0 ? (ascii ? '-' : '\u2212') : '+';
  const absMinutes = Math.abs(offsetMinutes);
  const hours = Math.floor(absMinutes / 60);
  const rest = absMinutes % 60;

  if (padded) {
    return `${sign}${String(hours).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  }
  const tail = rest === 0 ? '' : `:${String(rest).padStart(2, '0')}`;
  return `${prefix}${sign}${hours}${tail}`;
}

export function formatTimezoneCity(
  zone: string,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  const english =
    CITY_ALIASES[zone] ?? (zone.split('/').pop() ?? zone).replace(/_/g, ' ');
  if (english === 'Ho Chi Minh City') {
    return m.settingsTimezoneCityHoChiMinh;
  }
  return english;
}

export function formatTimezoneName(
  zone: string,
  options: { readonly at?: Date; readonly locale?: Locale } = {}
): string {
  const { at = new Date(), locale = 'en' } = options;
  if (STANDARD_ZONES.has(zone)) return 'UTC';
  if (zone.startsWith('Etc/GMT')) {
    const offset = getTimezoneOffsetMinutes(zone, at);
    return offset === null ? zone : formatGmtOffset(offset);
  }
  return formatTimezoneCity(zone, locale);
}

/**
 * One-line human label for an IANA zone at `at` (e.g. "Ho Chi Minh City\u00a0(GMT+7)").
 */
export function formatTimezoneLabel(
  zone: string,
  options: { readonly at?: Date; readonly locale?: Locale } = {}
): string {
  const { at = new Date(), locale = 'en' } = options;
  const name = formatTimezoneName(zone, { at, locale });
  if (STANDARD_ZONES.has(zone) || zone.startsWith('Etc/GMT')) {
    return name;
  }
  const offset = getTimezoneOffsetMinutes(zone, at);
  if (offset === null) return name;
  return `${name}\u00a0(${formatGmtOffset(offset)})`;
}

export function normalizeTimezoneQuery(value: string): string {
  return foldSearchText(value.replace(/_/g, ' ').replace(/\u2212/g, '-'));
}

export function createTimezoneChoice(
  id: string,
  at: Date = new Date(),
  locale: Locale = 'en'
): TimezoneChoice {
  const segments = id.split('/').map((part) => part.replace(/_/g, ' '));
  const offsetMinutes = getTimezoneOffsetMinutes(id, at);
  const fixed = id.startsWith('Etc/') && offsetMinutes !== null;
  const offsetLabel = formatGmtOffset(offsetMinutes);
  const city = fixed ? offsetLabel : formatTimezoneCity(id, locale);
  const rawCity = segments[segments.length - 1] ?? id;
  const region =
    fixed || segments.length <= 1 ? '' : segments.slice(0, -1).join(' · ');

  const offsetKeys =
    offsetMinutes === null
      ? ''
      : [
          formatGmtOffset(offsetMinutes, { ascii: true }),
          formatGmtOffset(offsetMinutes, { ascii: true }).replace('gmt', 'utc'),
          formatGmtOffset(offsetMinutes, { ascii: true, padded: true }),
        ].join(' ');

  return {
    id,
    city,
    region,
    offsetMinutes,
    offsetLabel,
    searchKey: normalizeTimezoneQuery(
      `${id} ${city} ${rawCity} ${region} ${offsetKeys}`
    ),
  };
}

/** Choices sorted west to east by today's offset, then alphabetically by city. */
export function buildTimezoneChoices(
  ids: readonly string[],
  at: Date = new Date(),
  locale: Locale = 'en'
): readonly TimezoneChoice[] {
  const choices = ids.map((id) => createTimezoneChoice(id, at, locale));
  choices.sort((left, right) => {
    const byOffset = (left.offsetMinutes ?? 0) - (right.offsetMinutes ?? 0);
    if (byOffset !== 0) return byOffset;
    return left.city.localeCompare(right.city);
  });
  return choices;
}

export function matchesTimezoneChoice(
  choice: TimezoneChoice,
  query: string
): boolean {
  const normalized = normalizeTimezoneQuery(query);
  if (normalized.length === 0) return true;
  return choice.searchKey.includes(normalized);
}

export interface TimezoneRowDisplay {
  readonly value: string;
  readonly badge?: string;
}

export function resolveTimezoneRowDisplay(
  state: TimezoneSettingsState,
  options: {
    readonly workspace: boolean;
    readonly locale?: Locale;
    readonly at?: Date;
  }
): TimezoneRowDisplay {
  const { workspace, locale = 'en', at = new Date() } = options;
  const m = getMessages(locale);

  if (state.loading || state.saving) {
    return { value: m.settingsTimezoneLoading };
  }

  const loaded = workspace
    ? Boolean(state.workspaceLoaded)
    : Boolean(state.personalLoaded);
  if (!loaded) {
    return {
      value:
        state.failed || state.resolved
          ? m.settingsTimezoneUnknown
          : m.settingsTimezoneAccountPending,
    };
  }

  const choice = workspace ? state.workspace : state.personal;
  if (choice !== 'auto') {
    return { value: formatTimezoneLabel(choice, { at, locale }) };
  }

  const effective = resolveEffectiveTimezone(state);
  if (workspace || !state.resolved || effective.trim().length === 0) {
    return { value: m.settingsTimezoneAuto };
  }

  return {
    value: formatTimezoneLabel(effective, { at, locale }),
    badge: m.settingsTimezoneAutoShort,
  };
}

export function formatTimezoneRateLimitMessage(
  diagnostics: TimezoneRateLimitDiagnostics | null | undefined,
  options: { readonly coolingDown: boolean; readonly locale?: Locale }
): string {
  const { coolingDown, locale = 'en' } = options;
  const m = getMessages(locale);

  const delay = diagnostics?.retryAfterSeconds ?? null;
  const rateLimit = diagnostics?.rateLimit ?? null;
  const hasVercelChallenge = rateLimit?.includes('challenge=vercel') ?? false;
  const details = rateLimit
    ?.split('; ')
    .filter((field) => field.length > 0 && !field.endsWith('=unknown'))
    .join('; ');

  const lines: string[] = [
    coolingDown ? m.settingsTimezoneRateLimited : m.settingsTimezoneRetry,
  ];
  if (hasVercelChallenge) {
    lines.push(m.settingsTimezoneRateLimitedChallenge);
  } else if (rateLimit?.startsWith('reason=upstream-or-edge;')) {
    lines.push(m.settingsTimezoneRateLimitedUpstream);
  }
  if (coolingDown && delay !== null && delay > 0) {
    lines.push(
      formatMessage(
        m.settingsTimezoneRateLimitedRetryAfter,
        { seconds: delay },
        locale
      )
    );
  }
  if (details && details.length > 0) {
    lines.push(
      formatMessage(m.settingsTimezoneRateLimitedDetails, { details }, locale)
    );
  }
  return lines.join('\n');
}
