import type { Store } from '../store.ts';
import type { App, AppKind, Row, SetUses } from './app.ts';

/**
 * The kinds of all apps, by name. `list.ts` fills it. It stands alone so that
 * the file of an app can use what works on any kind.
 */
const KINDS = new Map<string, AppKind>();

let setUses: SetUses | undefined;

/** What the planner itself has, and a move to the account. */
const TAKEN = ['list', 'task', 'event', 'note', 'contact', 'move', 'subtask'];
const TAKEN_TABLES =
  'meta lists list_ids tasks events moves days totals notes contacts subtasks'.split(
    ' '
  );
/** The store's own columns, and names that an export uses beside the fields. */
const TAKEN_COLUMNS =
  'id created_at changed_at deleted_at deleted_on deletion state with moved ids'.split(
    ' '
  );

/** Throws at the start of the app, so a mistake can't reach a file. */
export function checkApps(apps: readonly App[]): void {
  const names = new Set(TAKEN);
  const all = new Set(TAKEN_TABLES);
  const claim = (taken: Set<string>, name: string) => {
    if (taken.has(name)) throw new Error(`The name ${name} is taken`);
    taken.add(name);
  };
  for (const { kinds, tables = [], bring } of apps) {
    for (const one of kinds) {
      const { kind, table, columns, made = [], closed, points = {} } = one;
      claim(names, kind);
      // An import has to know the new ID before something points to it.
      for (const target of bring ? [] : Object.values(points))
        if (!names.has(target))
          throw new Error(`${kind} has to come after ${target}`);
      claim(all, table);
      for (const column of [...columns, ...made])
        if (TAKEN_COLUMNS.includes(column))
          throw new Error(`${kind} can't have the column ${column}`);
      if (closed && !bring) throw new Error(`${kind} needs a way to import`);
    }
    for (const table of tables) claim(all, table);
  }
}

export function register({ kinds, uses }: Pick<App, 'kinds' | 'uses'>): void {
  for (const kind of kinds) {
    if (KINDS.has(kind.kind)) throw new Error(`Two kinds named ${kind.kind}`);
    KINDS.set(kind.kind, kind);
  }
  if (uses && setUses) throw new Error('Two apps keep the shared files');
  setUses ??= uses;
}

/** After an entry was saved, in the same step. */
export const noteFiles = (store: Store, kind: AppKind, row: Row): void =>
  kind.files && setUses?.(store, kind.kind, row.id, kind.files(store, row));

/** After entries of a table were deleted for good, in the same step. */
export function noteErased(store: Store, table: string, ids: string[]): void {
  const kind = [...KINDS.values()].find((one) => one.table === table);
  if (!kind?.files) return;
  for (const id of ids) setUses?.(store, kind.kind, id, []);
}

export const isAppKind = (kind: unknown): kind is string =>
  typeof kind === 'string' && KINDS.has(kind);

export function kindNamed(kind: string): AppKind {
  const found = KINDS.get(kind);
  if (!found) throw new Error('No app has this kind');
  return found;
}

/** Every kind, and where its entries are. */
export const tablesOfKinds = (): [kind: string, table: string][] =>
  [...KINDS.values()].map(({ kind, table }) => [kind, table]);

/** While this holds for a row of the table, it isn't deleted for good. */
export const keepsIn = (table: string): string | undefined =>
  [...KINDS.values()].find((kind) => kind.table === table)?.keeps;

/** What goes into the trash along with a list, and the column that says which. */
export const withLists = (store: Store): [kind: AppKind, column: string][] =>
  [...KINDS.values()].flatMap((kind) =>
    kind.withList && store.hasTable(kind.table) ? [[kind, kind.withList]] : []
  );

/** Those that keep earlier versions, each table once. */
export const withVersions = (store: Store): AppKind[] => [
  ...new Map(
    [...KINDS.values()]
      .filter(({ table, versions }) => versions && store.hasTable(table))
      .map((kind) => [kind.table, kind])
  ).values(),
];
