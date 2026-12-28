import { Failed } from '../engine/calls.ts';
import {
  list,
  maybe,
  oneOf,
  only,
  orNull,
  Refused,
  whole,
  words,
  yesNo,
} from '../pages/check.ts';

const id = words(36, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const name = words(400);
const directory = only({
  root: id,
  opens: maybe(id),
  start: maybe(words(36, /^(last|[a-f0-9-]{36})$/)),
  workspaces: list(
    only({
      id,
      name,
      projects: list(
        only({
          id,
          name,
          workspaceId: id,
          unfinished: maybe(yesNo),
          sample: maybe(name),
        }),
        128
      ),
    }),
    128
  ),
});

export function projectsOf(raw: unknown) {
  const data = directory(raw);
  const seen = new Set<string>();
  const workspaces = (data.workspaces as unknown[]).map((value) => {
    const space = value as {
      id: string;
      name: string;
      projects: Record<string, unknown>[];
    };
    const projects = space.projects
      .filter((p) => !p.unfinished)
      .map((p) => {
        const key = id(p.id);
        if (p.workspaceId !== space.id || seen.has(key)) throw new Refused();
        seen.add(key);
        return { id: key, name: name(p.name), isSample: Boolean(p.sample) };
      });
    return { id: space.id, name: space.name, projects };
  });
  const opens = id(data.opens ?? data.root);
  if (!seen.has(opens)) throw new Failed('workspace_deleted');
  return {
    workspaces,
    opens,
    start: !data.start ? 'first' : data.start === 'last' ? 'last' : 'chosen',
  };
}

export const datasetsOf = list(
  only({
    name,
    id: words(80, /^[A-Za-z0-9][A-Za-z0-9-]*$/),
    count: whole(),
    fields: list(
      only({
        label: words(80),
        type: oneOf(
          'text',
          'longtext',
          'number',
          'boolean',
          'date',
          'choice',
          'relation'
        ),
      }),
      30
    ),
  }),
  500
);
export const backupsOf = only({
  backups: list(only({ createdAt: whole(), size: whole() }), 5000),
});
const categories = [
  'logs',
  'usage',
  'analytics',
  'audit',
  'versions',
  'snapshots',
  'chat',
  'media',
] as const;
export function keepsOf(raw: unknown) {
  const rows = list(
    only({
      category: oneOf(...categories),
      keep(value: unknown) {
        if (
          value === 'forever' ||
          value === 7 ||
          value === 30 ||
          value === 90 ||
          value === 365
        )
          return value;
        throw new Refused();
      },
    }),
    categories.length,
    categories.length
  )(raw);
  if (new Set(rows.map((row) => row.category)).size !== categories.length)
    throw new Refused();
  return rows.map(({ category, keep }) => ({ what: category, keep }));
}

const field = orNull(words(131072));
export const profileOf = only({
  me: only({
    name: field,
    role: field,
    about: field,
    goals: field,
    focus: field,
    people: field,
    preferences: field,
  }),
  complete: whole(0, 100),
});

const actions = new Map([
  ['POST /api/workspaces', 'project-added'],
  ['POST /api/collections', 'dataset-added'],
  ['DELETE /api/logs', 'logs-cleared'],
  ['POST /api/backups', 'backup-created'],
  ['PUT /api/mind/profile/:kind', 'profile-updated'],
]);
const event = only({
  ts: whole(),
  actor: oneOf('user', 'model', 'import', 'system'),
  action: words(1024),
  outcome: words(1024),
});
const completed = new Set([
  'accepted',
  'done',
  'agreed',
  'on',
  'off',
  'until_deleted',
]);
function isDone(outcome: unknown) {
  if (typeof outcome !== 'string') return null;
  if (completed.has(outcome) || /^days_[0-9]+$/.test(outcome)) return true;
  return outcome === 'error' ? false : null;
}

export function historyOf(raw: unknown) {
  const { events } = only({ events: list(event, 500) })(raw) as {
    events: ReturnType<typeof event>[];
  };
  return {
    hasMore: events.length > 200,
    events: events.slice(0, 200).map(({ ts, actor, action, outcome }) => ({
      at: ts,
      by: actor,
      what: actions.get(String(action)) ?? 'other',
      isDone: isDone(outcome),
    })),
  };
}
