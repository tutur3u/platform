import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { type FileHandle, open, rename, rm } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import { whileOpen } from '../lock/state.ts';
import type { OwnTable } from './own-calls.ts';

/**
 * A page can't write files. It may offer one of these kinds, and the person
 * chooses the place in the window of macOS. The page never learns where.
 */
type Kind = {
  extensions: [string, ...string[]];
  fits(bytes: Uint8Array): boolean;
};

const starts = (bytes: Uint8Array, signs: number[], at = 0) =>
  signs.every((sign, index) => bytes[at + index] === sign);
const isText = (bytes: Uint8Array) => {
  try {
    return !new TextDecoder('utf-8', { fatal: true })
      .decode(bytes)
      .includes('\0');
  } catch {
    return false;
  }
};

const KINDS: Readonly<Record<string, Kind>> = {
  png: {
    extensions: ['png'],
    fits: (bytes) =>
      starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  jpg: {
    extensions: ['jpg', 'jpeg'],
    fits: (bytes) => starts(bytes, [0xff, 0xd8, 0xff]),
  },
  webp: {
    extensions: ['webp'],
    fits: (bytes) =>
      starts(bytes, [0x52, 0x49, 0x46, 0x46]) &&
      starts(bytes, [0x57, 0x45, 0x42, 0x50], 8),
  },
  vcf: { extensions: ['vcf'], fits: isText },
  md: { extensions: ['md'], fits: isText },
  json: { extensions: ['json'], fits: isText },
};

export const MOST_BYTES = 32 * 1_024 * 1_024;
/** macOS allows 255 bytes; the rest is for the ending. */
const NAME_BYTES = 200;

/** A name that is only a name: no folder, not hidden, and it reads as it is. */
export function suggestedName(given: string, kind: string): string {
  const [ending] = KINDS[kind]?.extensions ?? [kind];
  let name = given
    .toWellFormed()
    .normalize('NFC')
    // Slashes, the colon that Finder shows as one, control and direction signs.
    .replace(/[/\\:\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '');
  if (name.toLowerCase().endsWith(`.${ending}`))
    name = name.slice(0, -ending.length - 1);
  let short = '';
  for (const sign of name) {
    if (Buffer.byteLength(short + sign) > NAME_BYTES) break;
    short += sign;
  }
  return `${short.replace(/[\s.]+$/, '') || 'Tuturuuu'}.${ending}`;
}

export type SaveAnswer =
  | { ok: true; value: 'saved' | 'cancelled' }
  | {
      ok: false;
      status: 0;
      code:
        | 'invalid_request'
        | 'too_large'
        | 'not_clicked'
        | 'busy'
        | 'cancelled'
        | 'wrong_ending'
        | 'disk_full'
        | 'failed';
    };
const no = (code: Extract<SaveAnswer, { ok: false }>['code']): SaveAnswer => ({
  ok: false,
  status: 0,
  code,
});

export type SaveHost = {
  /** The app's window shows where to save. Null: the person closed it. */
  choose(name: string, extensions: string[]): Promise<string | null>;
};
/** What the channel knows about the page that asks. */
export type SavePage = {
  /** A real press just now. Asking uses it up. */
  wasClicked(): boolean;
  /** The same document is still there, and the app isn't locked. */
  isCurrent(): boolean;
};

function read(given: unknown) {
  if (typeof given !== 'object' || given === null) return null;
  if (Reflect.ownKeys(given).map(String).sort().join() !== 'bytes,kind,name')
    return null;
  const { name, kind, bytes } = given as Record<string, unknown>;
  if (typeof name !== 'string' || name.length > 1_000) return null;
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind)) return null;
  if (!(bytes instanceof Uint8Array)) return null;
  return { name, kind, bytes, rule: KINDS[kind] as Kind };
}

/**
 * All of it or nothing: a new file beside the place, then one rename. `still` is
 * asked right before that, and what it throws leaves the place as it was. What
 * is too large for the memory comes as a function that writes it part by part.
 */
export async function writeBeside(
  path: string,
  bytes: Uint8Array | string | ((file: FileHandle) => Promise<void>),
  { mode = 0o644, still }: { mode?: number; still?: () => void } = {}
): Promise<void> {
  const beside = join(dirname(path), `.${randomUUID()}.tuturuuu`);
  const file = await open(beside, 'wx', mode);
  // A long one may still be on its way when the app quits.
  const forget = () => rmSync(beside, { force: true });
  process.once('exit', forget);
  try {
    try {
      if (typeof bytes === 'function') await bytes(file);
      else await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    still?.();
    await rename(beside, path);
  } catch (error) {
    await rm(beside, { force: true }).catch(() => {});
    throw error;
  } finally {
    process.removeListener('exit', forget);
  }
}

/** One for the whole app, so that only one window can ask at a time. */
export function createSaveFile(host: SaveHost) {
  let isAsking = false;
  return async (page: SavePage, given: unknown): Promise<SaveAnswer> => {
    const wanted = read(given);
    if (!wanted) return no('invalid_request');
    const { name, kind, bytes, rule } = wanted;
    if (bytes.byteLength > MOST_BYTES) return no('too_large');
    if (!rule.fits(bytes)) return no('invalid_request');
    if (isAsking) return no('busy');
    if (!page.isCurrent()) return no('cancelled');
    if (!page.wasClicked()) return no('not_clicked');
    isAsking = true;
    try {
      const path = await host.choose(suggestedName(name, kind), [
        ...rule.extensions,
      ]);
      if (!page.isCurrent()) return no('cancelled');
      if (path === null) return { ok: true, value: 'cancelled' };
      // Adding the ending here could replace a file that nobody agreed to.
      if (!rule.extensions.includes(extname(path).slice(1).toLowerCase()))
        return no('wrong_ending');
      await writeBeside(path, bytes);
      return { ok: true, value: 'saved' };
    } catch (error) {
      // The error would name a folder of this computer.
      const { code } = (error ?? {}) as { code?: string };
      return no(
        code === 'ENOSPC' || code === 'EDQUOT' ? 'disk_full' : 'failed'
      );
    } finally {
      isAsking = false;
    }
  };
}

/** What the page may say to the person. Everything else is only "failed". */
const TOLD: readonly string[] = [
  'busy',
  'wrong_ending',
  'too_large',
  'disk_full',
];

/** The call `saveFile` for the pages. The answer is one fixed word, never a path. */
export function saveTable(host: SaveHost): OwnTable {
  const save = createSaveFile({
    // A place chosen before the app was locked doesn't count, also when
    // somebody has unlocked it again before the window closed.
    choose: (name, extensions) =>
      whileOpen(() => host.choose(name, extensions), null),
  });
  return {
    names: ['saveFile'],
    // This uses up the click, so `run` is only reached after one.
    afterClick: ['saveFile'],
    asks: ['saveFile'],
    async run(_name, value, isCurrent): Promise<OwnAnswer> {
      const answer = await save({ wasClicked: () => true, isCurrent }, value);
      if (answer.ok) return answer;
      const { code } = answer;
      if (TOLD.includes(code)) return { ok: true, value: code };
      return {
        ok: false,
        why: code === 'invalid_request' ? 'not-allowed' : 'failed',
      };
    },
  };
}
