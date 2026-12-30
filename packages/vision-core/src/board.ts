/**
 * What a vision board holds. The page and the store both read it with this
 * file, so neither can keep something that the other one refuses.
 *
 * Every item has an ID that never changes and is never used again. `v` rises
 * with each change of the item, but the same `v` doesn't mean the same content:
 * two copies of a board can both have changed it. `gone` names removed items.
 */

/**
 * Where a new board begins. Format 1 keeps every item in here. A board with an item
 * outside is written as format 2, and stays that: an app that knows only format 1
 * says so and leaves the board alone, and still opens all others.
 */
export const SPACE = { width: 1600, height: 1000 } as const;
/** So far beyond `SPACE` an item may lie, on each side. A broken number ends here. */
export const REACH = 20_000;
/** The shortest side of an item. */
export const LEAST = 40;
export const MOST = {
  items: 200,
  photos: 60,
  links: 20,
  gone: 1_000,
  boardTitle: 120,
  text: 2_000,
  goal: 200,
  note: 1_000,
  alt: 300,
  name: 1_024,
  /** Of the whole content, as JSON. */
  content: 1_000_000,
} as const;
/** Photos are made this small before they are kept. */
export const PHOTO = {
  side: 1_600,
  bytes: 450_000,
  /** What a person may choose. It is only read, never kept. */
  file: 40_000_000,
  pixels: 64_000_000,
} as const;

export const COLOURS = [
  'plain',
  'peach',
  'mint',
  'sky',
  'lilac',
  'butter',
] as const;
export const SIZES = ['s', 'm', 'l', 'xl'] as const;
export const FITS = ['cover', 'whole'] as const;
export const LINK_KINDS = ['task', 'habit'] as const;
export type Colour = (typeof COLOURS)[number];
export type Size = (typeof SIZES)[number];
export type Fit = (typeof FITS)[number];

export type Box = { x: number; y: number; w: number; h: number };
type Common = Box & { id: string; v: number };
export type PhotoItem = Common & {
  kind: 'photo';
  /** Comes from the bytes of the photo. The bytes are kept beside the board. */
  photo: string;
  /** What it shows, for somebody who can't see it. */
  alt: string;
  fit: Fit;
};
export type TextItem = Common & {
  kind: 'text';
  text: string;
  size: Size;
  colour: Colour;
};
/**
 * Only the kind and the ID. The board belongs to this Mac, but a habit belongs to
 * an account, so its name must not stay here. Format 1 has a place for a name, and
 * that is always empty.
 */
export type Link = {
  kind: (typeof LINK_KINDS)[number];
  id: string;
  name: string;
};
export type GoalItem = Common & {
  kind: 'goal';
  title: string;
  note: string;
  /** A day, such as 2027-06-30. */
  due: string | null;
  /** From 0 to 100. */
  progress: number;
  colour: Colour;
  links: Link[];
};
export type Item = PhotoItem | TextItem | GoalItem;
export type Board = {
  /** 2 once an item was put outside `SPACE`. It never goes back. */
  format: 1 | 2;
  /** The last one lies on top. */
  items: Item[];
  gone: { id: string; v: number }[];
};

export const emptyBoard = (): Board => ({ format: 1, items: [], gone: [] });

/** `newer`: made by a later app, so it is left as it is. */
export class BadBoard extends Error {
  readonly why: 'newer' | 'broken' | 'too-large';
  constructor(why: BadBoard['why'], message: string = why) {
    super(message);
    this.why = why;
  }
}
const broken = (what: string): never => {
  throw new BadBoard('broken', what);
};
const tooLarge = (what: string): never => {
  throw new BadBoard('too-large', what);
};

type Json = Record<string, unknown>;
/** Exactly these fields. One that nobody knows would be lost without a word. */
function fields(value: unknown, names: readonly string[]): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return broken('not an object');
  if (Object.keys(value).sort().join() !== [...names].sort().join())
    return broken('other fields');
  return value as Json;
}
function list(value: unknown, most: number, name: string): unknown[] {
  if (!Array.isArray(value)) return broken(name);
  return value.length > most ? tooLarge(name) : value;
}

/** Line breaks and tabs stay. Other control characters and half ones go. */
export const cleaned = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
    .toWellFormed();
function words(value: unknown, longest: number, name: string): string {
  if (typeof value !== 'string') return broken(name);
  const text = cleaned(value);
  return text.length > longest ? tooLarge(name) : text;
}
export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const uuid = (value: unknown): string => (isUuid(value) ? value : broken('id'));
function whole(value: unknown, least: number, most: number): number {
  return Number.isSafeInteger(value) &&
    Number(value) >= least &&
    Number(value) <= most
    ? Number(value)
    : broken('number');
}
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T =>
  all.find((one) => one === value) ?? broken('not known');

/** Whether this day exists, written as 2027-06-30. */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const day = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

const COMMON = ['kind', 'id', 'v', 'x', 'y', 'w', 'h'];
const OWN = {
  photo: ['photo', 'alt', 'fit'],
  text: ['text', 'size', 'colour'],
  goal: ['title', 'note', 'due', 'progress', 'colour', 'links'],
} as const;

/** A habit of the app itself has a word instead of a number, such as "water". */
export const isLinkId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\w-]{1,64}$/.test(value);

function readLink(value: unknown): Link {
  const given = fields(value, ['kind', 'id', 'name']);
  if (!isLinkId(given.id)) return broken('link');
  words(given.name, MOST.name, 'link');
  return {
    kind: oneOf(given.kind, LINK_KINDS),
    id: given.id,
    name: '',
  };
}

function readItem(value: unknown, reach: number): Item {
  const kind = oneOf((value as Json | null)?.kind, [
    'photo',
    'text',
    'goal',
  ] as const);
  const given = fields(value, [...COMMON, ...OWN[kind]]);
  const w = whole(given.w, LEAST, SPACE.width);
  const h = whole(given.h, LEAST, SPACE.height);
  const common = {
    id: uuid(given.id),
    v: whole(given.v, 1, Number.MAX_SAFE_INTEGER),
    x: whole(given.x, -reach, SPACE.width + reach - w),
    y: whole(given.y, -reach, SPACE.height + reach - h),
    w,
    h,
  };
  if (kind === 'photo')
    return {
      kind,
      ...common,
      photo: uuid(given.photo),
      alt: words(given.alt, MOST.alt, 'alt'),
      fit: oneOf(given.fit, FITS),
    };
  if (kind === 'text')
    return {
      kind,
      ...common,
      text: words(given.text, MOST.text, 'text'),
      size: oneOf(given.size, SIZES),
      colour: oneOf(given.colour, COLOURS),
    };
  if (given.due !== null && !isDay(given.due)) return broken('due');
  return {
    kind,
    ...common,
    title: words(given.title, MOST.goal, 'goal'),
    note: words(given.note, MOST.note, 'note'),
    due: given.due,
    progress: whole(given.progress, 0, 100),
    colour: oneOf(given.colour, COLOURS),
    links: list(given.links, MOST.links, 'links').map(readLink),
  };
}

/** Throws `BadBoard`. What it gives back holds only what is written above. */
export function readBoard(text: string): Board {
  if (text.length > MOST.content) return tooLarge('content');
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch {
    return broken('no JSON');
  }
  const format = (root as Json | null)?.format;
  if (typeof format === 'number' && format > 2) throw new BadBoard('newer');
  const given = fields(root, ['format', 'items', 'gone']);
  if (format !== 1 && format !== 2) return broken('format');
  const reach = format === 2 ? REACH : 0;
  const items = list(given.items, MOST.items, 'items').map((one) =>
    readItem(one, reach)
  );
  const gone = list(given.gone, MOST.gone, 'gone').map((one) => {
    const { id, v } = fields(one, ['id', 'v']);
    return { id: uuid(id), v: whole(v, 1, Number.MAX_SAFE_INTEGER) };
  });
  const ids = [...items, ...gone].map(({ id }) => id);
  if (new Set(ids).size !== ids.length) return broken('an ID twice');
  if (photosOf({ items }).length > MOST.photos) return tooLarge('photos');
  return { format, items, gone };
}

/** Always in the same order, so the same board is always the same text. */
export const writeBoard = ({ format, items, gone }: Board): string =>
  JSON.stringify({
    format,
    items: items.map((item) => {
      const given: Json = { ...item };
      const names = [...COMMON, ...OWN[item.kind]];
      return Object.fromEntries(names.map((name) => [name, given[name]]));
    }),
    gone: gone.map(({ id, v }) => ({ id, v })),
  });

/** Whether format 1 has no place for it. */
export const isOutside = ({ x, y, w, h }: Box): boolean =>
  x < 0 || y < 0 || x + w > SPACE.width || y + h > SPACE.height;

/** The photos on a board, each once. */
export const photosOf = ({ items }: Pick<Board, 'items'>): string[] => [
  ...new Set(
    items.flatMap((item) => (item.kind === 'photo' ? item.photo : []))
  ),
];

/** What is written on it, for the search and the line in a list. */
export const wordsOf = ({ items }: Pick<Board, 'items'>): string =>
  items
    .flatMap((item) =>
      item.kind === 'goal'
        ? [item.title, item.note]
        : [item.kind === 'text' ? item.text : item.alt]
    )
    .map((text) => text.trim())
    .filter(Boolean)
    .join('\n');
