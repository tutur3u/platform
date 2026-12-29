import {
  isId,
  type ListFields,
  listFields,
  type TaskFields,
  taskFields,
} from '../this-mac/fields.ts';

/**
 * What every installed app and the server say to each other. An app of another
 * channel may be older or newer, so a number stands for the whole of it. Who
 * does not know the number sends nothing and changes nothing.
 */
export const PROTOCOL = 1;

export type Kind = 'list' | 'task';
/** `trash`: null while it is in use, else what was deleted in one step. */
export type Value = (ListFields | TaskFields) & { trash: string | null };
export type Fields = Record<string, unknown>;

/** What is changed together, compared together and chosen together. */
export const PARTS: Record<Kind, Record<string, readonly string[]>> = {
  list: { name: ['name'], look: ['status', 'colour'], trash: ['trash'] },
  task: {
    name: ['name'],
    description: ['description'],
    list: ['list'],
    priority: ['priority'],
    dates: ['start', 'end'],
    done: ['completed'],
    trash: ['trash'],
  },
};

/** One entry as the server has it. A later state has a higher version. */
export type Entry = { kind: Kind; id: string; version: number; value: Value };

export type Change = {
  /** Made with the edit and never again, so the server writes it once. */
  id: string;
  protocol: number;
  kind: Kind;
  entry: string;
  /** A part, or "new" for an entry that the server does not have yet. */
  part: string;
  /** What the person saw. Null for a new one. To delete, the whole entry. */
  before: Fields | null;
  after: Fields;
};

export type Refused = 'gone' | 'not-allowed' | 'no-access';
export type Outcome =
  | { is: 'saved'; entry: Entry }
  /** Somebody else was first. Nothing was written. */
  | { is: 'conflict'; entry: Entry }
  | { is: 'refused'; why: Refused };

export type Hello = {
  protocol: { from: number; to: number };
  account: string;
  /** The server's clock. Only this makes offline use last longer. */
  time: number;
  workspaces: { id: string; name: string; revision: number }[];
};
export type Part = {
  account: string;
  workspace: string;
  revision: number;
  /** How many entries there are in all parts together. */
  total: number;
  entries: Entry[];
  next: number | null;
};

/** No clear answer. A change that was sent may or may not be saved. */
export class NoAnswer extends Error {}
/** The server says clearly that this account may not open this workspace. */
export class NoAccess extends Error {}
/** The sign-in is over, or it is another account. Nothing is deleted. */
export class SignInAgain extends Error {}
/** The server no longer speaks, or does not yet speak, what this app does. */
export class OtherProtocol extends Error {}

export type Remote = {
  hello(): Promise<Hello>;
  read(workspace: string, from: number): Promise<Part>;
  send(workspace: string, change: Change): Promise<Outcome>;
  /** Which of these changes the server has really stored. */
  receipts(workspace: string, ids: string[]): Promise<string[]>;
};

export const isKind = (value: unknown): value is Kind =>
  value === 'list' || value === 'task';

/** Throws if a field is missing or wrong, whoever wrote it. */
export function valueOf(kind: Kind, given: Fields): Value {
  const { trash } = given;
  if (trash !== null && !isId(trash)) throw new Error('Not a deletion');
  const fields = kind === 'list' ? listFields(given) : taskFields(given);
  return { ...fields, trash };
}

/** Ticked twice is ticked, whenever that was. The same goes for the trash. */
const LOOSE = new Set(['completed', 'trash']);
export function same(names: readonly string[], a: Fields, b: Fields): boolean {
  return names.every((name) =>
    LOOSE.has(name)
      ? (a[name] === null) === (b[name] === null)
      : a[name] === b[name]
  );
}

export function pick(from: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(names.map((name) => [name, from[name]]));
}

/** What a change is compared by: a deletion looks at everything. */
export function compared({ kind, part, after }: Change): readonly string[] {
  const names = PARTS[kind][part];
  if (!names) throw new Error('No such part');
  return part === 'trash' && after.trash !== null
    ? Object.values(PARTS[kind]).flat()
    : names;
}
