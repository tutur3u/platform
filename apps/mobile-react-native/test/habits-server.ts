// An in-memory server with the shape of the habit routes the app uses. It counts
// for the day it is asked about.
// Synthetic fixtures only. No real people, IDs or habits.
import { HabitsApi } from '../src/data/habits-api';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import type { Fetch } from '../src/data/request';
import type { WorkspaceAccess } from '../src/data/workspace-access';
import { WorkspaceRequests } from '../src/data/workspace-requests';
import {
  aggregateHabitPeriodEntries,
  getHabitPeriodForDate,
  isHabitTargetMet,
  parseHabitEntry,
  parseHabitTracker,
} from '../src/logic/habits';
import { addCalendarDays, parseDateKey } from '../src/logic/shared/zonedTime';
import { FakeChallenge, type FakeResponse, headersOf, json } from './fakes';
import { FakeEntry } from './kept-entry';

export const ME = 'user-1';
export const OTHER = 'user-2';
export const WS = 'ws-1';

type Row = Record<string, unknown> & { id: string };
export type EntryRow = Row & {
  tracker_id: string;
  user_id: string;
  entry_date: string;
  occurred_at: string;
  updated_at: string;
  /** One more with every write. The phone hears of it only from `settle`. */
  revision: number;
  values: Record<string, unknown>;
  primary_value: number | null;
  note: string | null;
  tags: string[];
};

export type HabitRequest = {
  method: string;
  path: string;
  body: Record<string, unknown>;
  headers: Headers;
};
type Rule = (
  request: HabitRequest,
  next: () => FakeResponse
) => FakeResponse | Promise<FakeResponse>;

export const field = (key: string, type = 'number', extra: object = {}) => ({
  key,
  label: key,
  type,
  required: true,
  options: [],
  ...extra,
});

const CHANGED = json({ error: 'This was changed somewhere else' }, 409);

export class HabitsServer {
  now = new Date('2026-06-10T05:00:00Z');
  enabled = true;
  trackers: Row[] = [];
  entries: EntryRow[] = [];
  readonly receipts = new Map<
    string,
    { body: string; entry: string; revision: number }
  >();
  readonly requests: HabitRequest[] = [];
  rule: Rule | null = null;
  /** The phone's access token; throws while it cannot get one. */
  token: () => Promise<string | null> = async () => 'token-1';
  /** How many entries one answer may have at most. */
  pageSize = 1000;
  /** What the server sends as the other member's name. */
  otherName = 'Someone else';
  readonly challenge = new FakeChallenge();
  /** The phone's one entry for what is not confirmed. */
  phone = new FakeEntry();
  readonly sessionEnded = jest.fn();
  private ids = 0;
  /** The day the current request asks about. */
  private today = '';

  get writes(): HabitRequest[] {
    return this.requests.filter(({ method }) => method !== 'GET');
  }

  /** What the shell hands to a feature. */
  access(): WorkspaceAccess {
    let ids = 0;
    return {
      apiBase: 'https://platform.example.test',
      tasksBase: 'https://tasks.example.test/',
      financeBase: 'https://finance.example.test/',
      calendarBase: 'https://calendar.example.test/',
      token: () => this.token(),
      fetch: this.fetch,
      challenge: this.challenge,
      newId: () => `operation-${++ids}`,
      keptAdds: new KeptAdds(new FakeEntry()),
      keptEntries: new KeptEntries(this.phone),
      userId: ME,
      signal: new AbortController().signal,
      sessionEnded: this.sessionEnded,
    };
  }

  api() {
    const access = this.access();
    return new HabitsApi(
      new WorkspaceRequests({ ...access, base: access.tasksBase })
    );
  }

  /** Drinking water: a running total for the day. */
  habit(id: string, extra: object = {}): Row {
    const row = {
      id,
      ws_id: WS,
      name: `Habit ${id}`,
      description: null,
      color: 'BLUE',
      icon: 'Repeat',
      tracking_mode: 'event_log',
      target_period: 'daily',
      target_operator: 'gte',
      target_value: 3,
      primary_metric_key: 'value',
      aggregation_strategy: 'sum',
      input_schema: [field('value')],
      quick_add_values: [],
      freeze_allowance: 0,
      recovery_window_periods: 0,
      use_case: 'counter',
      template_category: 'custom',
      composer_mode: 'measurement',
      composer_config: { progress_variant: 'ring' },
      start_date: '2026-01-01',
      created_by: ME,
      is_active: true,
      archived_at: null,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      ...extra,
    };
    this.trackers.push(row);
    return row;
  }

  /** Something done or not done, once a day. */
  check(id: string, extra: object = {}): Row {
    return this.habit(id, {
      tracking_mode: 'daily_summary',
      target_value: 1,
      primary_metric_key: 'done',
      aggregation_strategy: 'boolean_any',
      input_schema: [field('done', 'boolean')],
      composer_mode: 'quick_check',
      ...extra,
    });
  }

  entry(
    trackerId: string,
    day: string,
    value: unknown,
    extra: Partial<EntryRow> = {}
  ): EntryRow {
    const tracker = this.trackers.find(({ id }) => id === trackerId);
    const at = extra.occurred_at ?? `${day}T05:00:00+00:00`;
    const row: EntryRow = {
      id: `entry-${++this.ids}`,
      ws_id: WS,
      tracker_id: trackerId,
      user_id: ME,
      entry_kind: tracker?.tracking_mode ?? 'event_log',
      entry_date: day,
      occurred_at: at,
      values: { [String(tracker?.primary_metric_key)]: value },
      primary_value: typeof value === 'number' ? value : value ? 1 : 0,
      note: null,
      tags: [],
      created_at: at,
      updated_at: at,
      revision: 1,
      ...extra,
    };
    this.entries.push(row);
    return row;
  }

  readonly fetch: Fetch = async (url, init) => {
    const request: HabitRequest = {
      method: String(init.method),
      path: url.replace(/^https:\/\/[^/]+/, ''),
      body: init.body ? JSON.parse(String(init.body)) : {},
      headers: new Headers(init.headers),
    };
    this.requests.push(request);
    const next = () => this.handle(request);
    const answer = this.rule ? await this.rule(request, next) : next();
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  private handle({ method, path, body }: HabitRequest): FakeResponse {
    const [, ws, id, entries, entryId] =
      /^\/api\/v1\/workspaces\/([^/]+)\/habit-trackers(?:\/([^/?]+))?(\/entries)?(?:\/([^/?]+))?/.exec(
        path
      ) ?? [];
    if (!this.enabled || ws !== WS) return json({ error: 'Not found' }, 404);
    const today = /[?&]today=([\d-]+)/.exec(path)?.[1];
    const seen = new URL(path, 'https://tasks.example.test').searchParams.get(
      'expected_updated_at'
    );
    this.today = today ?? this.now.toISOString().slice(0, 10);
    const away = Date.parse(`${this.today}T12:00:00Z`) - this.now.getTime();
    if (Math.abs(away) > 1.5 * 864e5) {
      return json({ error: 'Invalid request' }, 400);
    }
    if (!id) {
      if (method === 'POST') return this.createTracker(body);
      return this.list(path.includes('archived=include'));
    }
    if (method === 'POST' && path.includes('/restore')) {
      return this.restore(id, seen);
    }
    const tracker = this.active().find((row) => row.id === id);
    if (!tracker) return json({ error: 'Habit tracker not found' }, 404);
    if (!entries) {
      if (method === 'GET') return this.detail(tracker);
      if (method === 'DELETE') {
        if (seen && seen !== tracker.updated_at) return CHANGED;
        tracker.archived_at = this.stamp();
      } else {
        const { expected_updated_at: expected, ...change } = body;
        if (expected && expected !== tracker.updated_at) return CHANGED;
        Object.assign(
          tracker,
          // Defaults for what a change leaves out.
          {
            use_case: 'generic',
            template_category: 'custom',
            composer_mode: 'advanced_custom',
            composer_config: {},
          },
          change,
          { updated_at: this.stamp() }
        );
      }
      return method === 'DELETE' ? json({ success: true }) : json({ tracker });
    }
    if (!entryId) {
      return method === 'GET'
        ? this.ownEntries(id, path)
        : this.createEntry(tracker, body);
    }
    if (entryId === 'settle') return this.settle(id, body);
    if (entryId === 'if-absent') {
      if (!this.canLogOnlyNew) return { status: 405, body: '' };
      const isTaken =
        tracker.tracking_mode === 'daily_summary' &&
        !this.receipts.has(String(body.idempotency_key)) &&
        this.entries.some(
          (row) =>
            row.tracker_id === id &&
            row.user_id === ME &&
            row.entry_date === body.entry_date
        );
      return isTaken
        ? json({ error: 'This day already has an entry' }, 409)
        : this.createEntry(tracker, body);
    }
    const mine = this.entries.find(
      (row) => row.id === entryId && row.user_id === ME
    );
    const known = new URL(path, 'https://tasks.example.test').searchParams.get(
      'expected_revision'
    );
    if (method === 'DELETE') {
      if (mine && seen && seen !== mine.updated_at) return CHANGED;
      if (mine && known && Number(known) !== mine.revision) return CHANGED;
      this.entries = this.entries.filter((row) => row !== mine);
      return json({ success: true });
    }
    if (!mine) return json({ error: 'Habit tracker entry not found' }, 404);
    if (!('primary_value' in body) || !/Z$/.test(String(body.occurred_at))) {
      return json({ error: 'Internal server error' }, 500);
    }
    const {
      expected_updated_at: expected,
      expected_revision: version,
      ...change
    } = body;
    if (expected && expected !== mine.updated_at) return CHANGED;
    if (version !== undefined && version !== mine.revision) return CHANGED;
    Object.assign(mine, change, {
      updated_at: this.stamp(),
      revision: mine.revision + 1,
    });
    return json({ entry: mine });
  }

  /** The person's own entries of a habit, a page at a time. */
  private ownEntries(id: string, path: string): FakeResponse {
    const own = this.entries.filter(
      (row) => row.tracker_id === id && row.user_id === ME
    );
    const query = new URL(path, 'https://tasks.example.test').searchParams;
    const size = Math.min(Number(query.get('limit')), this.pageSize);
    const from = Number(query.get('after') ?? 0);
    const rest = own.slice(from);
    return json({
      entries: rest.slice(0, size),
      next: rest.length > size ? String(from + size) : null,
    });
  }

  private createEntry(tracker: Row, body: Record<string, unknown>) {
    const { idempotency_key, ...rest } = body;
    const key = String(idempotency_key);
    const text = JSON.stringify(rest);
    const receipt = this.receipts.get(key);
    if (receipt) {
      const entry = this.entries.find(({ id }) => id === receipt.entry);
      if (receipt.body !== text) {
        return json(
          {
            error: 'This operation key was already used for a different entry',
          },
          409
        );
      }
      return entry
        ? json({ entry, replayed: true })
        : json(
            {
              error:
                'This operation was already applied and its entry has since been removed',
            },
            409
          );
    }
    const existing =
      tracker.tracking_mode === 'daily_summary' &&
      this.entries.find(
        (row) =>
          row.tracker_id === tracker.id &&
          row.user_id === ME &&
          row.entry_date === body.entry_date
      );
    const values = body.values as Record<string, unknown>;
    const fields = {
      values,
      note: (body.note as string | undefined) ?? null,
      tags: (body.tags as string[] | undefined) ?? [],
      occurred_at: String(body.occurred_at ?? this.now.toISOString()),
      updated_at: this.stamp(),
    };
    const entry = existing
      ? Object.assign(existing, fields, { revision: existing.revision + 1 })
      : this.entry(
          tracker.id,
          String(body.entry_date),
          values[String(tracker.primary_metric_key)],
          { ...fields, created_at: fields.updated_at }
        );
    this.receipts.set(key, {
      body: text,
      entry: entry.id,
      revision: entry.revision,
    });
    return json({ entry, replayed: false }, 201);
  }

  /** Without them, as on a server from before, the routes take no POST. */
  canSettle = true;
  canLogOnlyNew = true;
  /** What it says of who wrote an entry last. */
  proof = (isOwn: boolean, revision: number): object => ({
    is_own_version: isOwn,
    revision: isOwn ? revision : null,
  });

  /** Another device writes to an entry, maybe the same as it says already. */
  elsewhere(change: Partial<EntryRow> = {}, entry = this.entries[0]): void {
    if (!entry) throw new Error('no entry to change');
    const revision = entry.revision + 1;
    Object.assign(entry, { updated_at: this.stamp() }, change, { revision });
  }

  private settle(id: string, body: Record<string, unknown>): FakeResponse {
    if (!this.canSettle) return { status: 405, body: '' };
    const key = String(body.idempotency_key);
    const receipt = this.receipts.get(key);
    if (!receipt) {
      this.receipts.set(key, { body: 'settled', entry: '', revision: 0 });
    }
    const entry = this.entries.find(
      (row) => row.id === receipt?.entry && row.tracker_id === id
    );
    if (!entry) {
      const isRemoved = receipt !== undefined && receipt.entry !== '';
      const outcome = isRemoved ? 'removed' : 'never_saved';
      return json({ entry: null, outcome, ...this.proof(false, 0) });
    }
    const isOwn = entry.revision === receipt?.revision;
    return json({
      entry,
      outcome: 'saved',
      ...this.proof(isOwn, entry.revision),
    });
  }

  private createTracker(body: Record<string, unknown>) {
    const { creation_key, ...rest } = body;
    const id = `habit-${String(creation_key)}`;
    const known = this.trackers.find((row) => row.id === id);
    if (known) return json({ tracker: known, created: false });
    const tracker = this.habit(id, { ...rest, created_at: this.stamp() });
    return json({ tracker, created: true }, 201);
  }

  private member = (id: string) => ({
    user_id: id,
    display_name: id === ME ? 'Me' : this.otherName,
  });

  private active = () => this.trackers.filter((row) => !row.archived_at);

  /** Moves on by a moment, so that no two changes carry the same time. */
  private stamp(): string {
    this.now = new Date(this.now.getTime() + 1);
    return this.now.toISOString();
  }

  private restore(id: string, seen: string | null): FakeResponse {
    const tracker = this.trackers.find((row) => row.id === id);
    if (!tracker) return json({ error: 'Habit tracker not found' }, 404);
    if (tracker.archived_at) {
      if (seen && seen !== tracker.updated_at) return CHANGED;
      Object.assign(tracker, { archived_at: null, updated_at: this.stamp() });
    }
    return json({ tracker });
  }

  private list(archived: boolean): FakeResponse {
    return json({
      trackers: (archived ? this.trackers : this.active()).map((row) => {
        const { tracker, current_member, team } = this.summary(row);
        return { tracker, current_member, team, leaderboard: [] };
      }),
      members: [this.member(ME), this.member(OTHER)],
      scope: 'self',
      scopeUserId: ME,
      viewerUserId: ME,
    });
  }

  private detail(row: Row): FakeResponse {
    const latest = this.entries
      .filter(({ tracker_id }) => tracker_id === row.id)
      .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))
      .slice(0, 50)
      .map((entry) => ({ ...entry, member: this.member(entry.user_id) }));
    return json({ ...this.summary(row), entries: latest });
  }

  private summary(row: Row) {
    const tracker = parseHabitTracker(row);
    const mine = this.entries.filter(
      (entry) => entry.tracker_id === row.id && entry.user_id === ME
    );
    const today = parseDateKey(this.today);
    if (!today) throw new Error(this.today);
    const step = tracker.targetPeriod === 'daily' ? 1 : 7;
    const metrics = Array.from({ length: 12 }, (_, index) => {
      const period = getHabitPeriodForDate(
        tracker.targetPeriod,
        addCalendarDays(today, (index - 11) * step)
      );
      const { total, entryCount } = aggregateHabitPeriodEntries(
        tracker,
        mine.map(parseHabitEntry),
        period.startDate,
        period.endDate
      );
      return {
        period_start: period.periodStart,
        period_end: period.periodEnd,
        total,
        success: isHabitTargetMet(
          total,
          tracker.targetValue,
          tracker.targetOperator
        ),
        entry_count: entryCount,
      };
    });
    const latest = [...mine].sort(
      (a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)
    )[0];
    return {
      tracker: row,
      team: null,
      member_summaries: [],
      leaderboard: [
        {
          member: this.member(OTHER),
          current_streak: 4,
          current_period_total: 77,
        },
      ],
      current_period_metrics: metrics,
      current_member: latest && {
        member: this.member(ME),
        total: 0,
        entry_count: mine.length,
        current_period_total: metrics.at(-1)?.total,
        latest_entry_date: latest.entry_date,
        latest_occurred_at: latest.occurred_at,
        streak: {
          current_streak: metrics.filter(({ success }) => success).length,
          best_streak: 9,
          consistency_rate: 62.5,
        },
      },
    };
  }
}
