import { createHash } from 'node:crypto';
import { isUuid, type Loaded, type PlaceApp } from '../app.ts';

const path = '/api/v1/workspaces/:workspace/calendar/events';
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function instant(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(
      value
    ) ||
    !Number.isFinite(Date.parse(value))
  )
    throw new Error('Expected an instant');
  return Date.parse(value);
}

// Match packages/utils/src/encryption/stored-text.ts in the standalone app.
function looksLikeEncryptedText(text: string): boolean {
  return (
    text.length >= 40 &&
    text.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/u.test(text)
  );
}

/**
 * A word for a calendar outside, the same for its events and its connection.
 * Its own name is often somebody's address, and that stays out of the page.
 */
const originOf = (workspace: string, calendar: string): string =>
  createHash('sha256')
    .update(`${workspace} ${calendar}`)
    .digest('hex')
    .slice(0, 16);

function event(value: unknown, workspace: string): Loaded | null {
  if (!object(value) || !isUuid(value.ws_id) || !isUuid(value.id))
    throw new Error('Expected a calendar event');
  // The personal calendar also returns invitations belonging to other workspaces.
  if (value.ws_id !== workspace) {
    if (value.locked === true) return null;
    throw new Error('Unexpected workspace');
  }
  if (
    !(value.title == null || typeof value.title === 'string') ||
    !(value.description == null || typeof value.description === 'string') ||
    !(
      value.location === undefined ||
      value.location === null ||
      typeof value.location === 'string'
    )
  )
    throw new Error('Unexpected event');
  const start = instant(value.start_at);
  const end = instant(value.end_at);
  if (start > end) throw new Error('Unexpected event times');
  const encrypted = value.is_encrypted === true;
  const title = value.title ?? '';
  const description = value.description ?? '';
  const location = value.location ?? '';
  const hideTitle = encrypted || looksLikeEncryptedText(title);
  const hideDescription = encrypted || looksLikeEncryptedText(description);
  const hideLocation = encrypted || looksLikeEncryptedText(location);
  const fields = {
    title: hideTitle ? '' : title,
    description: hideDescription ? '' : description,
    hidden: hideTitle || hideDescription || hideLocation,
    location: hideLocation ? '' : location,
    colour:
      typeof value.color === 'string' && /^[A-Z]{2,12}$/.test(value.color)
        ? value.color
        : 'GRAY',
    start,
    end,
    ...(typeof value.external_calendar_id === 'string' && {
      origin: originOf(workspace, value.external_calendar_id),
    }),
  };
  return {
    id: value.id,
    fields,
    locked: { start: 'not-yet', end: 'not-yet' },
    cannot: { change: 'not-yet', remove: 'not-yet' },
  };
}

/**
 * The calendars whose events surely come no more: switched off, or of an account
 * whose connection has ended. In a team, an account may belong to somebody else.
 * So a missing one only counts once the website asks to connect again.
 */
function lostIn(
  { accounts, connections }: Record<string, unknown>,
  hasEnded: boolean
): string[] {
  if (!Array.isArray(connections)) return [];
  const known = new Set(
    Array.isArray(accounts)
      ? accounts.filter(object).map(({ id }) => id)
      : undefined
  );
  const isLost = (one: Record<string, unknown>) =>
    one.is_enabled === false ||
    (hasEnded &&
      Array.isArray(accounts) &&
      typeof one.auth_token_id === 'string' &&
      !known.has(one.auth_token_id));
  const all = connections.filter(object);
  // Another connection may still bring the same calendar.
  const alive = new Set(
    all.filter((one) => !isLost(one)).map((one) => one.calendar_id)
  );
  return all
    .filter((one) => isLost(one) && !alive.has(one.calendar_id))
    .map((one) => one.calendar_id)
    .filter((one) => typeof one === 'string');
}

/** It is no entry, so it has an ID that nothing else has. */
const SYNC = '00000000-0000-4000-8000-000000000000';
/**
 * Whether the events that come from Google are up to date. Only one word and
 * the time of the last sync: no account, address or calendar goes to the page.
 */
function syncOf(value: unknown, workspace: string): Loaded {
  if (!object(value) || !object(value.health))
    throw new Error('Expected the state of the sync');
  const { state, reason, lastSuccessAt } = value.health;
  const { unavailable } = value;
  if (typeof state !== 'string' || typeof reason !== 'string')
    throw new Error('Expected the state of the sync');
  const isAll = Array.isArray(unavailable) && unavailable.length === 0;
  const known: Record<string, string> = {
    ...{ healthy: 'fine', syncing: 'fine' },
    ...{ disconnected: 'gone', paused: 'off' },
    degraded: /auth|reconnect/.test(reason) ? 'again' : 'late',
  };
  const said = Object.hasOwn(known, state) ? known[state] : undefined;
  const lost = lostIn(value, reason === 'reconnect_required').map((calendar) =>
    originOf(workspace, calendar)
  );
  return {
    id: SYNC,
    fields: {
      state: (isAll && said) || 'unsure',
      at: lastSuccessAt == null ? null : instant(lastSuccessAt),
      lost: [...new Set(lost)].sort().join(),
    },
  };
}

export const workspaceCalendar: PlaceApp = {
  app: 'calendar',
  routes: {
    events: {
      method: 'GET',
      on: 'calendar',
      path,
      query: { start_at: 'moment', end_at: 'moment' },
    },
    event: {
      method: 'GET',
      on: 'calendar',
      path: `${path}/:event`,
      parts: { event: 'id' },
    },
    sync: {
      method: 'GET',
      on: 'calendar',
      path: '/api/v1/workspaces/:workspace/calendar/sync-status',
    },
  },
  lists: {
    events: {
      given: { from: 'moment', to: 'moment' },
      async run(ask, { from, to }) {
        const start = instant(from);
        const end = instant(to);
        // At most six weeks in a month grid, including a clock change.
        if (end <= start || end - start > 43 * 86_400_000)
          throw new Error('Unexpected calendar range');
        // Without page_size the route walks its own cursor to completion.
        const result = await ask('events', {
          start_at: String(from),
          end_at: String(to),
        });
        if (
          !object(result) ||
          !Array.isArray(result.data) ||
          result.count !== result.data.length ||
          'has_more' in result ||
          'next_cursor' in result
        )
          throw new Error('Incomplete calendar');
        const rows = [];
        const ids = new Set<string>();
        for (const item of result.data) {
          const row = event(item, ask.workspace);
          if (!row) continue;
          const begins = Number(row.fields.start);
          const finishes = Number(row.fields.end);
          const before =
            begins === finishes ? begins < start : finishes <= start;
          if (ids.has(row.id) || before || begins >= end)
            throw new Error('Unexpected calendar range');
          ids.add(row.id);
          rows.push({ ...row, kind: 'event' });
        }
        return { rows, next: null };
      },
    },
    sync: {
      given: {},
      async run(ask) {
        const row = syncOf(await ask('sync'), ask.workspace);
        return { rows: [{ ...row, kind: 'sync' }], next: null };
      },
    },
  },
  kinds: {
    event: {
      notices: 'app',
      async load(ask, id) {
        if (!isUuid(id)) throw new Error('Expected an event ID');
        const item = await ask('event', { event: id });
        if (item === null) return null;
        const row = event(item, ask.workspace);
        if (row?.id !== id) throw new Error('Unexpected event');
        return row;
      },
    },
  },
};
