import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Question } from '../lumen/lumen.ts';
import type { Language } from '../lumen/text.ts';
import {
  flush,
  isThere,
  makeFolder,
  namesIn,
  remove,
  writeWhole,
} from '../this-mac/disk.ts';
import {
  type Copied,
  CopyError,
  type CopyFailure,
  failureOf,
  isInUse,
  markIn,
} from './copy.ts';
import { isUnused } from './databases.ts';
import { isFile } from './files.ts';
import { answerLumen, findHandover, findLumen } from './find.ts';
import { hasOwn, late, offer, summary } from './text.ts';
import type { Answer, CopyOrder } from './worker.ts';

export type TakeoverHost = {
  /** The person's own folder, in which the separate Lumen keeps its data. */
  home: string;
  /** Lumen's folder of this app. */
  folder: string;
  language: Language;
  ask(question: Question): Promise<number>;
  copy(order: CopyOrder, signal: AbortSignal): Promise<Answer>;
  /** Only tests change these. */
  now?(): number;
  waitMs?: number;
};

/** `placed`: the copy has its place, but nobody has seen it open yet. */
type Note = { state: 'placed' | 'opened'; id: string; handover?: string };
const NOTE = 'takeover.json';
const UNFINISHED = /^data\.new-[0-9a-f-]{36}$/;
const ID = /^[0-9a-f-]{36}$/;
const DATABASE = ['lumen.db', 'lumen.db-wal'];

/**
 * Brings the data of the separate Lumen into this app: as a copy, only if this
 * app has none of its own, and never half of it.
 */
export class Takeover {
  readonly #host: TakeoverHost;
  readonly #data: string;
  readonly #now: () => number;
  #declined = false;
  /** In place, but not opened yet. */
  #placed: (Copied & { handover?: string }) | null = null;

  constructor(host: TakeoverHost) {
    this.#host = host;
    this.#data = join(host.folder, 'data');
    this.#now = host.now ?? Date.now;
  }

  get isPlaced(): boolean {
    return this.#placed !== null;
  }

  /** The person has just clicked in Lumen to bring its data here. */
  get isExpected(): boolean {
    return findHandover(this.#host.home, this.#now()) !== null;
  }

  /**
   * Takes back a copy that has never opened, and what an interrupted one left.
   * No engine may run on the folder. A folder without this copy's own mark is
   * never touched.
   */
  recover(): void {
    const { folder } = this.#host;
    this.#placed = null;
    if (!isThere(folder)) return;
    for (const name of namesIn(folder))
      if (UNFINISHED.test(name)) remove(join(folder, name));
    const note = this.#note();
    if (note?.state !== 'placed') return;
    if (markIn(this.#data) === note.id) {
      // It leaves its place as a whole first, so half of it is never opened.
      const gone = this.#unfinished();
      renameSync(this.#data, gone);
      flush(folder);
      remove(gone);
    }
    const before = this.#before(note.id);
    if (!isThere(this.#data) && isThere(before)) {
      renameSync(before, this.#data);
      flush(folder);
    }
    remove(join(folder, NOTE));
    if (note.handover) this.#answer(note.handover, null);
  }

  /**
   * Before the engine starts. Null: Lumen can open, with a copy in its place or
   * with what was there. `copying` runs when the work begins.
   */
  async prepare(
    signal: AbortSignal,
    copying: () => void
  ): Promise<CopyFailure | null> {
    const { home, language, ask } = this.#host;
    this.recover();
    const from = findLumen(home);
    if (!from) return null;
    const asked = findHandover(home, this.#now());
    const handover = asked?.id;
    if (asked?.isLate) {
      this.#answer(asked.id, null);
      await ask(late(language));
      return null;
    }
    if (!this.#isFree()) {
      if (handover) {
        this.#answer(handover, null);
        await ask(hasOwn(language));
      }
      return null;
    }
    if (!handover) {
      if (this.#declined) return null;
      if ((await ask(offer(language))) !== 1) {
        this.#declined = true;
        return null;
      }
    }
    if (signal.aborted) return 'cancelled';
    copying();
    try {
      if (handover) await this.#untilClosed(from, signal);
      const copied = await this.#copy(from, signal);
      this.#place(copied, handover);
      return null;
    } catch (error) {
      const { why } = failureOf(error);
      if (handover) this.#answer(handover, null);
      return why;
    }
  }

  /** The engine has opened the copy. Throws if that can't be noted. */
  opened(): Question | null {
    const copied = this.#placed;
    if (!copied) return null;
    this.#write({ state: 'opened', id: copied.id });
    this.#placed = null;
    if (copied.handover) this.#answer(copied.handover, copied.records);
    return summary(this.#host.language, copied);
  }

  #answer(id: string, records: number | null): void {
    answerLumen(this.#host.home, id, records, this.#now());
  }

  #unfinished = () => join(this.#host.folder, `data.new-${randomUUID()}`);
  #before = (id: string) => join(this.#host.folder, `data.before-${id}`);

  /** Without it, the data stays: only whole and checked copies get its place. */
  #note(): Note | null {
    try {
      const text = readFileSync(join(this.#host.folder, NOTE), 'utf8');
      const note = JSON.parse(text) as Note;
      return ID.test(note.id) ? note : null;
    } catch {
      return null;
    }
  }

  #write(note: Note): void {
    writeWhole(join(this.#host.folder, NOTE), JSON.stringify(note));
  }

  /** Whether nobody has put anything into this app's Lumen. Unclear means no. */
  #isFree(): boolean {
    if (!isThere(this.#data)) return true;
    const look = this.#unfinished();
    try {
      if (isInUse(this.#data)) return false;
      const projects = join(this.#data, 'projects');
      mkdirSync(look, { mode: 0o700 });
      return [this.#data, ...namesIn(projects).map((n) => join(projects, n))]
        .filter((folder) => isFile(join(folder, 'lumen.db')))
        .every((folder, number) => {
          const place = join(look, String(number));
          mkdirSync(place, { mode: 0o700 });
          for (const name of DATABASE)
            if (isThere(join(folder, name)))
              copyFileSync(join(folder, name), join(place, name));
          return isUnused(join(place, 'lumen.db'));
        });
    } catch {
      return false;
    } finally {
      remove(look);
    }
  }

  /** Lumen quits after it has opened this app, which can take a moment. */
  async #untilClosed(from: string, signal: AbortSignal): Promise<void> {
    const until = Date.now() + (this.#host.waitMs ?? 120_000);
    while (isInUse(from)) {
      if (signal.aborted) throw new CopyError('cancelled');
      if (Date.now() > until) throw new CopyError('open');
      await sleep(250);
    }
  }

  async #copy(from: string, signal: AbortSignal): Promise<Copied> {
    const { folder, copy } = this.#host;
    makeFolder(folder);
    // A connected program may just have looked into Lumen, so once more.
    for (let isLast = false; ; isLast = true) {
      const to = this.#unfinished();
      const order = { from, to, place: this.#data };
      const answer = await copy(order, signal);
      if ('copied' in answer) {
        if (signal.aborted) throw new CopyError('cancelled');
        if (markIn(to) !== answer.copied.id) throw new CopyError('failed');
        return answer.copied;
      }
      // If its process was ended, nobody else has cleared this away.
      remove(to);
      if (answer.failure !== 'changed' || isLast)
        throw new CopyError(answer.failure);
    }
  }

  /** From the first name on, `recover` can put everything back. */
  #place(copied: Copied, handover?: string): void {
    const { folder } = this.#host;
    const made = namesIn(folder).find(
      (name) => UNFINISHED.test(name) && markIn(join(folder, name)) === copied.id
    );
    if (!made) throw new CopyError('failed');
    this.#write({ state: 'placed', id: copied.id, ...(handover && { handover }) });
    if (isThere(this.#data)) renameSync(this.#data, this.#before(copied.id));
    renameSync(join(folder, made), this.#data);
    flush(folder);
    this.#placed = { ...copied, ...(handover && { handover }) };
  }
}
