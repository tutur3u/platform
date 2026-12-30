import { firstLook } from '../../src/shared/theme/look';

/**
 * Stands in for this Mac while somebody works on a page in a browser: made-up entries in memory, gone with the next load.
 * It checks far less than the app does. `samples.ts` puts it into the page; the app is built without it.
 */
type Row = Record<string, unknown> & { id: string };
type Given = {
  kind: string;
  id: string;
  fields: Record<string, unknown>;
} & Record<string, unknown>;

const id = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
let last = 100;
const kinds: Record<string, Row[]> = {
  list: [{ id: id(1), name: 'Bakery', status: null, colour: null, open: 2 }],
  task: [
    {
      id: id(2),
      name: 'Order flour',
      list: id(1),
      priority: null,
      start: null,
      end: null,
      completed: null,
      description: null,
    },
    {
      id: id(3),
      name: 'Gọi điện cho nhà cung cấp',
      list: id(1),
      priority: null,
      start: null,
      end: null,
      completed: null,
      description: null,
    },
  ],
  event: [],
  contact: [
    {
      id: id(4),
      name: 'Nguyễn Thị Mẫu',
      company: 'Tiệm bánh Mẫu',
      phones: '0900 000 001',
      emails: 'mau@example.com',
      birthday: '--05-04',
      address: '',
      note: '',
      line: 'Tiệm bánh Mẫu',
      changed_at: 1,
      deleted_at: null,
    },
    {
      id: id(5),
      name: 'Sam Sample',
      company: '',
      phones: '0900 000 002\n0900 000 003',
      emails: '',
      birthday: null,
      address: '1 Example Street',
      note: '',
      line: '0900 000 002',
      changed_at: 1,
      deleted_at: null,
    },
  ],
};
const trash: { kind: string; row: Row; at: number }[] = [];
const rows = (kind: string) => (kinds[kind] ??= []);
const listeners = new Set<() => void>();
const find = ({ kind, id: which }: Given) =>
  rows(kind).find((row) => row.id === which);

const apps = {
  signedIn: false,
  here: false,
  pins: ['tasks', 'calendar'],
  open: null,
  hasOwn: true,
  own: [],
  kept: [],
  offline: false,
};
const look = { ...firstLook(), icon: null, packedIcon: 'night-sky', badge: null };

const having = (kind: string, typed: unknown) =>
  rows(kind)
    .filter((row) =>
      String(row.title ?? row.name ?? '')
        .toLowerCase()
        .includes(String(typed).trim().toLowerCase())
    )
    .map((row) => ({ ...row, kind }));
/** The lists whose name isn't the kind with an s. */
const LISTS: Record<string, string> = {
  cmsCollections: 'cms-collection',
  cmsEntries: 'cms-entry',
  presentations: 'slides',
};

const CALLS: Record<string, (given: Given) => unknown> = {
  read: (given) => find(given) ?? null,
  add(given) {
    const { kind, fields, id: chosen } = given;
    // An ID that the page chose adds one entry, however often it is sent.
    const there = chosen && find(given);
    if (there) return there;
    last += 1;
    const row = {
      ...fields,
      id: chosen || id(last),
      changed_at: Date.now(),
      deleted_at: null,
    };
    rows(kind).push(row);
    return row;
  },
  change: (given) =>
    Object.assign(find(given) ?? {}, given.fields, { changed_at: Date.now() }),
  changeSeen: (given) =>
    Object.assign(find(given) ?? {}, given.fields, { changed_at: Date.now() }),
  versions: () => [],
  // The app gives each found entry a `name`, whatever its kind calls it.
  find: ({ kind, typed }) =>
    having(kind, typed).map((row) => {
      const { title, name } = row as Record<string, unknown>;
      return { ...row, name: String(title ?? name ?? '') };
    }),
  findContacts: ({ typed }) =>
    rows('contact').filter((row) =>
      JSON.stringify(row)
        .toLowerCase()
        .includes(String(typed).trim().toLowerCase())
    ),
  search: ({ typed }) =>
    Object.keys(kinds).flatMap((kind) => having(kind, typed)),
  done: ({ id: which, ...rest }) =>
    Object.assign(find({ kind: 'task', id: which, fields: {} }) ?? {}, {
      completed: (rest as unknown as { done: boolean }).done
        ? Date.now()
        : null,
    }),
  remove(given) {
    const row = find(given);
    if (!row) return null;
    kinds[given.kind] = rows(given.kind).filter((one) => one !== row);
    trash.push({ kind: given.kind, row, at: Date.now() });
    return null;
  },
  bringBack({ kind, id: which }) {
    const at = trash.findIndex(
      (one) => one.kind === kind && one.row.id === which
    );
    const [one] = at < 0 ? [] : trash.splice(at, 1);
    if (one) rows(kind).push(one.row);
    return null;
  },
  trash: () =>
    trash.map(({ kind, row, at }) => ({
      kind,
      id: row.id,
      name: row.name ?? row.title ?? '',
      deleted_at: at,
    })),
  counts: () => ({
    open: rows('task').filter((row) => !row.completed).length,
    done: rows('task').filter((row) => row.completed).length,
  }),
  signIn: () => null,
  'apps.state': () => apps,
  'apps.open': () => null,
  'apps.pin': ({ app, on }) => {
    apps.pins = apps.pins.filter((one) => one !== app);
    if (on) apps.pins.push(String(app));
    return null;
  },
  'look.state': () => look,
  'look.icons': () => [],
};

export const samples = {
  /** Starting entries of one kind, for a page's own tests. */
  fill(kind: string, entries: Row[]) {
    kinds[kind] = entries;
  },
  async call(name: string, values: unknown) {
    // `forms` is every entry of the kind `form`.
    const change = /^look\.(mode|theme|textSize)$/.test(name)
      ? (given: Given) => void Object.assign(look, given)
      : undefined;
    const run =
      CALLS[name] ??
      change ??
      (name.endsWith('s')
        ? () => rows(LISTS[name] ?? name.slice(0, -1))
        : undefined);
    if (!run) return { ok: false as const, why: 'failed' as const };
    const value = structuredClone(run(values as Given));
    if (
      change ||
      [
        'add',
        'change',
        'changeSeen',
        'done',
        'remove',
        'bringBack',
        'apps.pin',
      ].includes(name)
    )
      for (const listener of listeners) listener();
    return { ok: true as const, value };
  },
  onChange(run: () => void) {
    listeners.add(run);
    return () => {
      listeners.delete(run);
    };
  },
  onSave: () => () => {},
  onGo: () => () => {},
};
if (typeof window !== 'undefined') Object.assign(window, { tuturuuu: samples });
