// An in-memory server with the shape of the calendar routes the app uses.
// Synthetic fixtures only. No real people, IDs or events.
import { CalendarApi } from '../src/data/calendar-api';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import type { Fetch } from '../src/data/request';
import {
  type WorkspaceAccess,
  workspaceAccess,
} from '../src/data/workspace-access';
import { FakeChallenge, type FakeResponse, headersOf, json } from './fakes';
import { FakeEntry } from './kept-entry';

export type Row = Record<string, unknown> & { id: string };

export const eventRow = (
  id: string,
  start: string,
  end: string,
  extra: object = {}
): Row => ({
  id,
  ws_id: 'mine',
  title: `Event ${id}`,
  description: '',
  location: null,
  start_at: start,
  end_at: end,
  color: 'BLUE',
  provider: 'tuturuuu',
  is_encrypted: false,
  ...extra,
});

export const occurrenceRow = (
  id: string,
  start: string,
  end: string,
  extra: object = {}
): Row => ({
  ...eventRow(id, start, end),
  seriesId: 's-1',
  seriesRevision: 1,
  originalStartLocal: start.slice(0, 19),
  is_all_day: false,
  recurrence: {
    frequency: 'weekly',
    interval: 2,
    timeZone: 'UTC',
    end: { type: 'never' },
  },
  ...extra,
});

export type Part =
  | 'events'
  | 'series'
  | 'event'
  | 'preference'
  | 'calendars'
  | 'connections'
  | 'accounts'
  | 'sync-status'
  | 'google-events'
  | 'features'
  | 'sync';

type Request = {
  part: Part;
  url: URL;
  headers: Headers;
  method: string;
  body: Record<string, unknown> | null;
};

export class CalendarServer {
  events: Row[] = [];
  series: Row[] = [];
  preferences: Record<string, object> = {};
  calendars: Record<string, unknown>[] = [];
  /** Their row IDs are `row-0`, `row-1` and so on. */
  connections: Record<string, unknown>[] = [];
  accounts: object[] = [];
  /** Null while the server does not have the route. */
  googleCalendars: object[] | null = null;
  /** Set to what the calendar list says about the person's rights. */
  rights: object = { canManage: true };
  lastSuccessAt: string | null = null;
  sync: object = { state: 'healthy' };
  failedCalendars: object[] = [];
  /** Null while the server does not have the route. */
  phoneSync: unknown = null;
  readonly requests: Request[] = [];
  /** Answers instead of the normal answer, or changes nothing. */
  rule: (
    request: Request
  ) => FakeResponse | Promise<FakeResponse | null> | null = () => null;

  readonly fetch: Fetch = async (address, init) => {
    const url = new URL(address);
    const request = {
      part: partOf(url.pathname),
      url,
      headers: new Headers(init.headers),
      method: String(init.method),
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    this.requests.push(request);
    const answer = (await this.rule(request)) ?? this.answer(request);
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  asked(part: Part): URL[] {
    return this.requests
      .filter((request) => request.part === part)
      .map(({ url }) => url);
  }

  /** The changes that arrived, with the path they were sent to. */
  get changes(): [string, unknown][] {
    return this.requests
      .filter(({ method }) => method !== 'GET')
      .map(({ url, body }) => [url.pathname, body]);
  }

  private readonly rowOf = (row: object, index: number) => ({
    id: `row-${index}`,
    ...row,
  });

  private answer(request: Request): FakeResponse {
    const { part, url, body } = request;
    const query = (name: string) => String(url.searchParams.get(name));
    switch (part) {
      case 'google-events': {
        if (!this.googleCalendars) return json({}, 404);
        if (!body) return json({ calendars: this.googleCalendars });
        const id = `google-${String(body.requestId)}`;
        const { title, start_at, end_at } = body;
        const known = this.events.find((event) => event.id === id);
        const row =
          known ??
          eventRow(id, String(start_at), String(end_at), {
            title,
            provider: 'google',
          });
        if (!known) this.events = [...this.events, row];
        return json({ event: row, accountEmail: 'me@example.test' });
      }
      case 'events':
        return json({
          data: within(this.events, query('start_at'), query('end_at')),
        });
      case 'series':
        return json({ data: within(this.series, query('from'), query('to')) });
      case 'event': {
        const id = url.pathname.split('/').at(-1);
        const row = this.events.find((event) => event.id === id);
        return row ? json(row) : json({}, 404);
      }
      case 'calendars': {
        if (!body) return json({ calendars: this.calendars, ...this.rights });
        const row = this.calendars.find(({ id }) => id === body.id);
        return row ? json(Object.assign(row, body)) : json({}, 404);
      }
      case 'connections': {
        const rows = this.connections.map(this.rowOf);
        if (!body) return json({ connections: rows });
        const index = rows.findIndex(({ id }) => id === body.id);
        const row = this.connections[index];
        if (!row) return json({}, 404);
        row.is_enabled = body.isEnabled;
        return json({ connection: this.rowOf(row, index) });
      }
      case 'features':
        return this.phoneSync === null
          ? json({}, 404)
          : json({ phoneSync: this.phoneSync });
      case 'sync':
        return json({ ok: true });
      case 'accounts':
        return json({ accounts: this.accounts });
      case 'sync-status':
        return json({
          health: { ...this.sync, lastSuccessAt: this.lastSuccessAt },
          failedCalendars: this.failedCalendars,
          unavailable: [],
        });
      case 'preference':
        return json(
          this.preferences[url.pathname.includes('/users/') ? 'own' : 'ws'] ?? {
            timezone: 'auto',
            first_day_of_week: 'auto',
          }
        );
    }
  }
}

function partOf(path: string): Part {
  if (path.endsWith('/calendar/google-events')) return 'google-events';
  if (path.endsWith('/calendar/features')) return 'features';
  if (path.endsWith('/calendar/sync')) return 'sync';
  if (path.endsWith('/calendar-settings')) return 'preference';
  if (path.endsWith('/calendar/series')) return 'series';
  if (path.endsWith('/calendars')) return 'calendars';
  if (path.endsWith('/calendar/connections')) return 'connections';
  if (path.endsWith('/calendar/auth/accounts')) return 'accounts';
  if (path.endsWith('/calendar/sync-status')) return 'sync-status';
  return path.endsWith('/calendar/events') ? 'events' : 'event';
}

const within = (rows: Row[], from: string, to: string) =>
  rows.filter(
    (row) =>
      Date.parse(String(row.start_at)) < Date.parse(to) &&
      Date.parse(String(row.end_at)) > Date.parse(from)
  );

export const calendarFor = (
  server: CalendarServer,
  token: () => Promise<string | null> = async () => 'token-1'
) =>
  new CalendarApi({
    apiBase: 'https://platform.example.test',
    calendarBase: 'https://calendar.example.test/',
    token,
    fetch: server.fetch,
  });

let ids = 0;

/** What the shell gives a feature for one account in one workspace. */
export const accessTo = (
  server: CalendarServer,
  signal: AbortSignal = new AbortController().signal,
  sessionEnded: () => void = () => {},
  { userId = 'user-1', keptAdds = new KeptAdds(new FakeEntry()) } = {}
): WorkspaceAccess =>
  workspaceAccess(
    {
      apiBase: 'https://platform.example.test',
      tasksBase: 'https://tasks.example.test/',
      financeBase: 'https://finance.example.test/',
      calendarBase: 'https://calendar.example.test/',
      token: async () => 'token-1',
      fetch: server.fetch,
      challenge: new FakeChallenge(),
      newId: () => `ID-${++ids}`,
      keptAdds,
      keptEntries: new KeptEntries(new FakeEntry()),
    },
    { userId, signal, sessionEnded }
  );

/** Holds every request of `part` until `release` is called. */
export function holdPart(server: CalendarServer, part: Part) {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  server.rule = async (request) => {
    if (request.part === part) await wait;
    return null;
  };
  return release;
}
