import type { OwnAnswer } from '../../shared/own-calls.ts';
import { isUuid, MOST, PHOTO } from '../../shared/vision/board.ts';
import { PHOTOS_AT_ONCE, VISION_CALLS } from '../../shared/vision/calls.ts';
import { isHeic } from '../../shared/vision/heic.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { failure, shaped } from '../this-mac/calls.ts';
import { NotAllowed } from '../this-mac/fields.ts';
import type { Convert } from './heic.ts';
import type { VisionStore } from './store.ts';
import type { Vision } from './vision.ts';

type Name = (typeof VISION_CALLS)[number];
type Given = Record<string, unknown>;
const LONGEST_SEARCH = 200;

class Refused extends Error {}
const refuse = (): never => {
  throw new Refused();
};

const idOf = (value: unknown): string => (isUuid(value) ? value : refuse());
/** Far too long is refused here, before anybody reads it. */
const textOf = (value: unknown, longest: number): string =>
  typeof value === 'string' && value.length <= longest ? value : refuse();
function numberOf(value: unknown): number {
  return Number.isSafeInteger(value) ? Number(value) : refuse();
}
/** The page says that a text is too long, so this has a reason of its own. */
function ownText(value: unknown, longest: number, field: string): string {
  if (typeof value !== 'string') return refuse();
  if (value.length > longest) throw new NotAllowed(field, 'too long');
  return value;
}
const titleOf = (value: unknown) =>
  ownText(value, 4 * MOST.boardTitle, 'title');
const contentOf = (value: unknown) => ownText(value, MOST.content, 'content');

const EMPTY: readonly unknown[] = [];
type Read = {
  fields: string[];
  /** The answer before the first board. */
  empty: unknown;
  /** Checks all it is given, and only then gives the question. */
  read(given: Given): (store: VisionStore) => unknown;
};
type Write = {
  fields: string[];
  /** Checks all it is given, and only then gives the change. */
  write(given: Given): (store: VisionStore) => unknown;
};

const READS: Partial<Record<Name, Read>> = {
  'vision.boards': {
    fields: [],
    empty: EMPTY,
    read: () => (store) => store.boards(),
  },
  'vision.trash': {
    fields: [],
    empty: EMPTY,
    read: () => (store) => store.trash(),
  },
  'vision.find': {
    fields: ['typed'],
    empty: EMPTY,
    read({ typed }) {
      const text = textOf(typed, LONGEST_SEARCH);
      return (store) =>
        store
          .find(text)
          .map(({ id, title, line }) => ({ id, name: title, line }));
    },
  },
  'vision.read': {
    fields: ['id'],
    empty: null,
    read({ id }) {
      const which = idOf(id);
      return (store) => {
        const row = store.read(which);
        return row && { ...row, parent: null };
      };
    },
  },
  'vision.photos': {
    fields: ['ids'],
    empty: EMPTY,
    read({ ids }) {
      if (!Array.isArray(ids) || ids.length > PHOTOS_AT_ONCE) return refuse();
      const which = ids.map(idOf);
      return (store) => store.photos(which);
    },
  },
};

const WRITES: Partial<Record<Name, Write>> = {
  'vision.add': {
    fields: ['id', 'fields'],
    write(given) {
      const id = idOf(given.id);
      const { title, content } = shaped(given.fields, ['title', 'content']);
      const fields = { title: titleOf(title), content: contentOf(content) };
      return (store) => ({ ...store.add(id, fields), parent: null });
    },
  },
  'vision.changeSeen': {
    fields: ['id', 'fields', 'seen'],
    write(given) {
      const id = idOf(given.id);
      const seen = numberOf(given.seen);
      const { title, content } = shaped(given.fields, [], ['title', 'content']);
      const fields = {
        ...(title !== undefined && { title: titleOf(title) }),
        ...(content !== undefined && { content: contentOf(content) }),
      };
      return (store) => ({
        changed_at: store.change(id, fields, seen).changed_at,
      });
    },
  },
  'vision.remove': {
    fields: ['id'],
    write({ id }) {
      const which = idOf(id);
      return (store) => {
        store.remove(which);
        // Nothing lies inside a board, so nothing goes along with it.
        return 0;
      };
    },
  },
  'vision.bringBack': {
    fields: ['id'],
    write({ id }) {
      const which = idOf(id);
      return (store) => store.bringBack(which);
    },
  },
  'vision.erase': {
    fields: ['id'],
    write({ id }) {
      const which = idOf(id);
      return (store) => store.erase(which);
    },
  },
  'vision.addPhoto': {
    fields: ['bytes'],
    write({ bytes }) {
      if (!(bytes instanceof Uint8Array) || bytes.length > PHOTO.bytes)
        return refuse();
      return (store) => store.addPhoto(bytes);
    },
  },
};

/** What the page Vision Board may ask. It reaches the boards and nothing else. */
export function visionTable(vision: Vision, convert: Convert): OwnTable {
  let isConverting = false;
  /** Nothing but a real HEIC file gets as far as the system, one at a time. */
  async function converted(bytes: unknown, ask: () => void) {
    if (!(bytes instanceof Uint8Array) || bytes.length > PHOTO.file)
      return refuse();
    if (!isHeic(bytes) || isConverting) return refuse();
    ask();
    isConverting = true;
    try {
      return await convert(bytes);
    } finally {
      isConverting = false;
    }
  }
  async function run(
    name: Name,
    value: unknown,
    isCurrent: () => boolean
  ): Promise<unknown> {
    // Asked before every change, and again when the wait before it is over.
    const ask = () => {
      if (!isCurrent()) throw new Error('The app was locked before this');
    };
    const read = READS[name];
    if (read) {
      const question = read.read(shaped(value, read.fields));
      if ((await vision.state(ask)).is !== 'ready') return refuse();
      return vision.store ? question(vision.store) : read.empty;
    }
    const write = WRITES[name];
    if (write) {
      const change = write.write(shaped(value, write.fields));
      ask();
      const store = await vision.storeToWrite(ask);
      ask();
      return change(store) ?? null;
    }
    if (name === 'vision.goBack') {
      const { from, number } = shaped(value, ['from', 'number']);
      if (from !== 'copy' && from !== 'aside') return refuse();
      const to = { from, number: numberOf(number) } as const;
      ask();
      return vision.goBack(to, ask);
    }
    if (name === 'vision.convertPhoto')
      return converted(shaped(value, ['bytes']).bytes, ask);
    shaped(value, []);
    if (name === 'vision.state') return vision.state(ask);
    ask();
    return vision.startNew(ask);
  }
  return {
    names: VISION_CALLS,
    afterClick: ['vision.erase', 'vision.goBack', 'vision.startNew'],
    async run(name, value, isCurrent): Promise<OwnAnswer> {
      try {
        return { ok: true, value: await run(name as Name, value, isCurrent) };
      } catch (error) {
        return failure(error);
      }
    },
  };
}
