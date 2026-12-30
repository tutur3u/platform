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

/** The engine's own list, checked. `opens` is null when that project is gone. */
export function directoryOf(raw: unknown) {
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
  // There is always one, so an empty list is no answer.
  if (!seen.size) throw new Refused();
  const root = id(data.root);
  const opens = id(data.opens ?? root);
  return {
    root,
    workspaces,
    opens: seen.has(opens) ? opens : null,
    /** What was chosen to open: a project, or `last` for the one used last. */
    chosen: data.start === 'last' ? 'last' : id(data.start ?? root),
    start: !data.start ? 'first' : data.start === 'last' ? 'last' : 'chosen',
  };
}
/** What Settings hears of it. */
export function projectsOf(raw: unknown) {
  const { root: _, chosen: __, ...rest } = directoryOf(raw);
  return rest;
}

const deletedProjects = only({
  days: whole(1, 3_650),
  projects: list(
    only({
      id,
      name,
      workspace: name,
      deletedAt: whole(),
      first: maybe(yesNo),
    }),
    1_000
  ),
});
const DAY_MS = 86_400_000;
/** Deleted projects that can come back, and until when that is sure. The first one always can. */
export function deletedOf(raw: unknown) {
  const data = deletedProjects(raw);
  const days = data.days as number;
  const projects = (data.projects as Record<string, unknown>[]).map((one) => ({
    id: id(one.id),
    name: name(one.name),
    workspace: name(one.workspace),
    until: one.first ? null : (one.deletedAt as number) + days * DAY_MS,
  }));
  return { days, projects };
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
  ['PATCH /api/workspaces/:id', 'project-renamed'],
  ['POST /api/workspaces/:id/delete', 'project-deleted'],
  ['POST /api/deleted-projects/:id/restore', 'project-restored'],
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
