import { readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { LumenError } from '../errors';
import { ensurePrivateDir } from '../paths';
import { writePrivateFile } from '../server/token';
import type { AudioKey } from './audio-key';
import { SealedReader } from './sealed-file';
import { KEEP_DAYS, type KeepDays, type KeptSound, type KeptSounds as Listed, LIVE_INPUT_RATE } from './types';

const FILE = /^([0-9a-f-]{36})\.kept$/;
const LIST = 'kept.json';
const PCM = 2;
const DAY = 86_400_000;
/** How often recordings that have been here long enough are looked for while Lumen runs. */
const SWEEP_MS = 6 * 3_600_000;
/** The most sound in one answer. */
export const PART_SECONDS = 30;
const SLACK_SECONDS = 3;

const entry = z.object({ id: z.string(), at: z.number(), seconds: z.number(), chat: z.string().optional(), turn: z.string().optional(), cut: z.boolean().optional() });
/** Nothing that was said is in this list, only when, how long, and the message it belongs to. */
const saved = z.object({ days: z.union(KEEP_DAYS.map((days) => z.literal(days)) as [z.ZodLiteral<0>, z.ZodLiteral<7>, ...z.ZodLiteral<KeepDays>[]]).nullable(), items: z.array(entry) });
type Entry = z.infer<typeof entry>;

/**
 * Recordings whose words are in a message. Each stays in the encrypted file it was recorded into, and a small list
 * beside them says which message it belongs to. The files are what counts: without the list they can still be
 * played and deleted.
 */
export class KeptSounds {
  private readonly folder: string;
  private readonly timer?: ReturnType<typeof setInterval>;
  /** Where the pieces of the recording that is being played begin. */
  private playing?: { id: string; pieces: { at: number; from: number; samples: number; piece: number }[]; whole: boolean };

  constructor(home: string, private readonly key: Pick<AudioKey, 'find'>, private readonly now = Date.now, private readonly paused = false) {
    this.folder = join(home, 'voice');
    if (this.paused) return;
    this.sweep();
    this.timer = setInterval(() => this.sweep(), SWEEP_MS);
    this.timer.unref();
  }

  /** `unread`: there is a list, and it does not open. Nobody may take that for "until deleted" and write it down. */
  private read(): z.infer<typeof saved> & { unread?: boolean } {
    let text: string;
    try {
      text = readFileSync(join(this.folder, LIST), 'utf8');
    } catch (error) {
      return { days: null, items: [], ...((error as NodeJS.ErrnoException).code === 'ENOENT' ? {} : { unread: true }) };
    }
    try {
      return saved.parse(JSON.parse(text));
    } catch {
      return { days: null, items: [], unread: true };
    }
  }

  /** Only a new choice of the person replaces a list that does not open. Until then the files speak for themselves. */
  private write({ unread, ...list }: ReturnType<KeptSounds['read']>, chosen = false) {
    if (unread && !chosen) return;
    ensurePrivateDir(this.folder);
    writePrivateFile(join(this.folder, LIST), JSON.stringify(list));
  }

  private path(id: string) { return join(this.folder, `${id}.kept`); }

  /** What is really there. Names come from the folder and never from a request. */
  private here(items: Entry[]): KeptSound[] {
    let names: string[];
    try {
      names = readdirSync(this.folder);
    } catch {
      return [];
    }
    const known = new Map(items.map((item) => [item.id, item]));
    return names.flatMap((name) => {
      const id = FILE.exec(name)?.[1];
      const info = id && statSync(join(this.folder, name), { throwIfNoEntry: false });
      if (!id || !info || !info.isFile()) return [];
      return [{ at: info.birthtimeMs || info.mtimeMs, seconds: info.size / PCM / LIVE_INPUT_RATE, ...known.get(id), id, bytes: info.size }];
    }).sort((a, b) => b.at - a.at);
  }

  get days(): KeepDays | null { return this.read().days; }

  list(): Listed {
    this.sweep();
    const { days, items, unread } = this.read();
    const recordings = this.here(items);
    return { days, recordings, ...(unread ? { unread } : {}), bytes: recordings.reduce((sum, { bytes }) => sum + bytes, 0) };
  }

  /** Takes over a recording that is complete. False when the person wants none kept. */
  add(path: string, item: Pick<Entry, 'id' | 'at' | 'seconds' | 'cut'>) {
    const list = this.read();
    if (list.days === 0) return false;
    renameSync(path, this.path(item.id));
    this.write({ ...list, items: [...list.items.filter(({ id }) => id !== item.id), item] });
    return true;
  }

  /** The message with its words was sent. */
  link(ids: readonly string[], chat: string, turn: string) {
    const list = this.read();
    const here = this.here(list.items).filter(({ id }) => ids.includes(id));
    if (!here.length) return;
    const linked = here.map(({ id, at, seconds, cut }) => ({ id, at, seconds, cut, chat, turn }));
    this.write({ ...list, items: [...list.items.filter(({ id }) => !linked.some((item) => item.id === id)), ...linked] });
  }

  /** The files first: when one stays, the list still shows it. */
  private drop(which: (item: KeptSound) => boolean) {
    const list = this.read();
    const gone = this.here(list.items).filter(which);
    if (!gone.length) return 0;
    if (gone.some(({ id }) => id === this.playing?.id)) this.playing = undefined;
    for (const { id } of gone) rmSync(this.path(id), { force: true });
    this.write({ ...list, items: list.items.filter(({ id }) => !gone.some((item) => item.id === id)) });
    return gone.length;
  }

  remove(id: string) { return this.drop((item) => item.id === id); }
  removeAll() { return this.drop(() => true); }
  /** Which recordings are of a chat stands only in the list. */
  removeChat(chat: string) {
    if (this.read().unread) throw new LumenError('voice_list_unread', 409);
    return this.drop((item) => item.chat === chat);
  }

  /** How many recordings each chat has. */
  chats() {
    const count = new Map<string, number>();
    for (const { chat } of this.here(this.read().items)) if (chat) count.set(chat, (count.get(chat) ?? 0) + 1);
    return count;
  }

  /** `null`: until they are deleted. `0`: none is kept from now on, and those that are here go too. */
  keep(days: KeepDays | null) {
    this.write({ ...this.read(), days }, true);
    this.sweep();
  }

  private sweep() {
    if (this.paused) return;
    const { days } = this.read();
    if (days === null) return;
    try {
      this.drop(({ at }) => at < this.now() - days * DAY || days === 0);
    } catch {
      // The next look tries again.
    }
  }

  /** Sound from this second on, at most `PART_SECONDS` of it. Every piece is checked before it leaves here. */
  async sound(id: string, from: number) {
    const item = this.here(this.read().items).find((one) => one.id === id);
    if (!item) throw new LumenError('voice_recording_gone', 404);
    const key = await this.key.find().catch(() => { throw new LumenError('voice_key_closed', 503); });
    const reader = new SealedReader(this.path(id), key, id);
    const known = this.playing?.id === id;
    try {
      return this.part(reader, item, from);
    } catch (error) {
      this.playing = undefined;
      if (!known) throw error;
      // It changed since it was looked through. What still opens is looked up again.
      return this.part(reader, item, from);
    } finally {
      reader.close();
    }
  }

  private part(reader: SealedReader, item: KeptSound, from: number) {
    if (this.playing?.id !== item.id) {
      let samples = 0;
      // The first piece only says when it began.
      const { found, whole } = reader.pieces();
      const pieces = found.map(({ at, bytes }, piece) => {
        const count = piece ? bytes / PCM : 0;
        samples += count;
        return { at, piece, samples: count, from: samples - count };
      }).filter((piece) => piece.samples);
      if (!pieces.length) throw new LumenError('voice_recording_damaged', 422);
      this.playing = { id: item.id, pieces, whole };
    }
    const { pieces, whole } = this.playing;
    const begin = Math.floor(from * LIVE_INPUT_RATE);
    const end = begin + PART_SECONDS * LIVE_INPUT_RATE;
    const parts = pieces.filter((piece) => piece.from < end && piece.from + piece.samples > begin)
      .map((piece) => reader.read(piece.piece, piece.at).subarray(Math.max(0, begin - piece.from) * PCM, Math.min(piece.samples, end - piece.from) * PCM));
    const last = pieces.at(-1)!;
    const seconds = (last.from + last.samples) / LIVE_INPUT_RATE;
    // One that a crash cut short has no end. There, only much less sound than the file has room for is damage.
    const expected = Math.max(item.seconds, item.bytes / PCM / LIVE_INPUT_RATE);
    return { pcm: Buffer.concat(parts), seconds, damaged: item.cut ? seconds < expected * 0.998 - SLACK_SECONDS : !whole };
  }

  close() { clearInterval(this.timer); }
}
