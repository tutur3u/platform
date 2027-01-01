/**
 * The habit routes for the habits check, with a second device of the same
 * person. The UI test decides when the phone loses its connection and asks the
 * second device to log or to compare.
 */
import { randomUUID } from 'node:crypto';
import { mondayOf, SHOWN, shownEntries, shownGarden } from './show-habits.mjs';

const workspace = (id, name, personal = false) => ({
  id,
  name,
  personal,
  created_at: '2026-01-01T00:00:00.000Z',
});
/** The UI test repeats these, because Swift cannot import them. */
export const WORKSPACES = [
  workspace('own', 'Zebra own', true),
  workspace('team', 'Zebra team'),
  // The person was removed after the phone had read the list of workspaces.
  workspace('left', 'Zebra left'),
  // A server without habits answers as if the route did not exist.
  workspace('old', 'Zebra old'),
];
/** What makes the run against a server that forgets its keys a proof. */
export const secondDeviceNoticed = (problems) =>
  problems.some((text) => /^The second device/u.test(text));

const ME = 'person';
const SECOND_DEVICE = 'x-second-device';
const at = () => new Date().toISOString();

const habitOf = (ws, extra = {}) => ({
  id: `water-${ws}`,
  ws_id: ws,
  name: 'Synthetic water',
  description: null,
  color: 'BLUE',
  icon: 'Repeat',
  tracking_mode: 'event_log',
  target_period: 'daily',
  target_operator: 'gte',
  target_value: 20,
  primary_metric_key: 'value',
  aggregation_strategy: 'sum',
  input_schema: [
    {
      key: 'value',
      label: 'Glasses',
      type: 'number',
      unit: 'glasses',
      required: true,
    },
  ],
  quick_add_values: [1],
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
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
  ...extra,
});

/**
 * `forgetKeys` adds an entry again when the phone repeats it. `several` gives
 * the person's own workspace a few habits with a history, for the pictures.
 */
export function habitsServer({
  forgetKeys = false,
  several = false,
  now = Date.now(),
} = {}) {
  const habitsOf = (ws) =>
    several && ws === 'own'
      ? SHOWN.map(({ habit }) => habitOf(ws, habit))
      : [habitOf(ws)];
  let entries = [];
  const receipts = new Map();
  const problems = [];
  /** How often each key arrived from the phone. */
  const arrivals = new Map();
  let network = 'online';
  let call;

  const member = { user_id: ME, display_name: 'Zebra' };
  const summary = (tracker, today) => {
    const mine = entries.filter((entry) => entry.tracker_id === tracker.id);
    const start = tracker.target_period === 'weekly' ? mondayOf(today) : today;
    const now = mine.filter(
      ({ entry_date }) => entry_date >= start && entry_date <= today
    );
    const values = now.map(({ primary_value }) => primary_value);
    const total =
      tracker.aggregation_strategy === 'sum'
        ? values.reduce((sum, value) => sum + value, 0)
        : Math.max(0, ...values);
    return {
      tracker,
      team: null,
      leaderboard: [],
      member_summaries: [],
      current_period_metrics: [
        {
          period_start: start,
          period_end: today,
          total,
          success: total >= tracker.target_value,
          entry_count: now.length,
        },
      ],
      current_member: {
        member,
        total,
        entry_count: mine.length,
        current_period_total: total,
        latest_entry_date: mine.at(-1)?.entry_date ?? null,
        latest_occurred_at: mine.at(-1)?.occurred_at ?? null,
        streak: { current_streak: 0, best_streak: 0, consistency_rate: 0 },
      },
    };
  };

  function add(tracker, sent, fromPhone) {
    const key = sent.idempotency_key;
    if (fromPhone) arrivals.set(key, (arrivals.get(key) ?? 0) + 1);
    const known = receipts.get(key);
    if (known && !forgetKeys)
      return entries.includes(known) ? { entry: known, replayed: true } : null;
    const now = at();
    const entry = {
      id: randomUUID(),
      ws_id: tracker.ws_id,
      tracker_id: tracker.id,
      user_id: ME,
      entry_kind: tracker.tracking_mode,
      entry_date: sent.entry_date,
      occurred_at: sent.occurred_at ?? at(),
      values: sent.values,
      primary_value: Number(sent.values[tracker.primary_metric_key]),
      note: null,
      tags: [],
      created_at: now,
      updated_at: now,
    };
    if (tracker.tracking_mode === 'daily_summary')
      entries = entries.filter(
        ({ tracker_id, entry_date }) =>
          tracker_id !== tracker.id || entry_date !== entry.entry_date
      );
    entries.push(entry);
    receipts.set(key, entry);
    return { entry, replayed: false };
  }
  for (const { habit, ...sent } of several ? shownEntries(now) : []) {
    const tracker = habitsOf('own').find(({ id }) => id === habit);
    add(tracker, { ...sent, idempotency_key: randomUUID() }, false);
  }

  /** True for a key that added an entry once, also one that is deleted. */
  const savedOnce = (key) => receipts.get(key)?.id !== undefined;

  /** Null for what the sign-in server answers. `drop` ends the connection. */
  function answer({ request, url, sent, person, json }) {
    // Only the UI test asks for this. The phone's own entries do not count.
    if (url.pathname === '/check-garden')
      return json({
        before: shownGarden(now),
        after: shownGarden(now, { mood: 4 }),
      });
    const fromPhone = !request.headers[SECOND_DEVICE];
    if (fromPhone && network === 'offline') return { drop: true };
    if (!person) return null;
    if (url.pathname === '/api/v1/workspaces') return json(WORKSPACES);
    const [, ws, id, more, entryId] =
      /^\/api\/v1\/workspaces\/([^/]+)\/habit-trackers(?:\/([^/]+))?(\/entries)?(?:\/([^/]+))?$/u.exec(
        url.pathname
      ) ?? [];
    if (!ws) return null;
    if (ws === 'left') return json({ error: 'Forbidden' }, 403);
    if (ws === 'old') return json({ error: 'Not found' }, 404);
    const today = url.searchParams.get('today');
    if (!id && request.method === 'GET')
      return json({
        trackers: habitsOf(ws).map((tracker) => summary(tracker, today)),
        members: [member],
        scope: 'self',
        scopeUserId: ME,
        viewerUserId: ME,
      });
    const tracker = habitsOf(ws).find((habit) => habit.id === id);
    if (!tracker) return json({ error: 'Not found' }, 404);
    const mine = entries.filter((entry) => entry.tracker_id === id);
    const reply = (value, status) =>
      fromPhone && network === 'lossy' ? { drop: true } : json(value, status);
    if (request.method === 'DELETE' && entryId) {
      entries = entries.filter((entry) => entry.id !== entryId);
      return reply({ success: true });
    }
    if (request.method === 'POST' && entryId === 'settle') {
      const key = sent.idempotency_key;
      // A late request with this key adds nothing any more.
      const wasSaved = savedOnce(key);
      if (!receipts.has(key)) receipts.set(key, {});
      const entry = receipts.get(key);
      // Nothing here changes an entry, so it is always the version of its key.
      return entries.includes(entry)
        ? reply({ entry, outcome: 'saved', is_own_version: true, revision: 1 })
        : reply({
            entry: null,
            outcome: wasSaved ? 'removed' : 'never_saved',
            is_own_version: false,
            revision: null,
          });
    }
    if (
      request.method === 'POST' &&
      entryId === 'if-absent' &&
      tracker.tracking_mode === 'daily_summary' &&
      !receipts.has(sent.idempotency_key) &&
      mine.some(({ entry_date }) => entry_date === sent.entry_date)
    )
      return reply({ error: 'This day already has an entry' }, 409);
    if (request.method === 'POST' && more) {
      const added = add(tracker, sent, fromPhone);
      return added
        ? reply(added, 201)
        : reply(
            {
              error:
                'This operation was already applied and its entry has since been removed',
            },
            409
          );
    }
    if (request.method !== 'GET') return json({ error: 'Not found' }, 404);
    if (more) return json({ entries: mine, next: null });
    return json({
      ...summary(tracker, today),
      entries: mine.map((entry) => ({ ...entry, member })).reverse(),
    });
  }

  const routes = (ws) => `/api/v1/workspaces/${ws}/habit-trackers`;
  const today = () => at().slice(0, 10);
  /** What the UI test reports. An error fails the test at that step. */
  const steps = {
    network(mode) {
      network = mode;
    },
    async 'second-logs'(body) {
      const { ws, value } = JSON.parse(body);
      const answer = await call(`${routes(ws)}/water-${ws}/entries`, {
        method: 'POST',
        body: JSON.stringify({
          entry_date: today(),
          values: { value },
          idempotency_key: randomUUID(),
        }),
      });
      if (answer.status !== 201) throw new Error(`Logging: ${answer.status}`);
    },
    async 'second-sees'(body) {
      const { ws, total, count } = JSON.parse(body);
      const answer = await call(
        `${routes(ws)}/water-${ws}?scope=self&today=${today()}`
      );
      const seen = await answer.json();
      const found = [
        seen.current_member.current_period_total,
        seen.entries.length,
      ].join(' in ');
      if (found === `${total} in ${count}`) return;
      problems.push(
        `The second device saw ${found} entries in ${ws}, not ${total} in ${count}`
      );
      throw new Error(problems.at(-1));
    },
    /** Without a repeat, nothing shows that the server adds an entry once. */
    repeated() {
      if ([...arrivals.values()].some((times) => times > 1)) return;
      problems.push('Proves nothing: the phone never repeated an entry');
      throw new Error(problems.at(-1));
    },
  };

  return {
    answer,
    steps,
    problems,
    /** `token` belongs to the same person as the phone's. */
    connect(port, token) {
      call = (path, options) =>
        fetch(`http://127.0.0.1:${port}${path}`, {
          ...options,
          headers: { Authorization: `Bearer ${token}`, [SECOND_DEVICE]: '1' },
        });
    },
  };
}
