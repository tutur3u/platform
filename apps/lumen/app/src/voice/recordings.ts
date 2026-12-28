import { readdirSync, renameSync, rmSync, statfsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { LumenError } from '../errors';
import { ensurePrivateDir } from '../paths';
import { redactStoredText } from '../secrets/redact';
import type { AudioKey } from './audio-key';
import { Cutter, type Stretch } from './cutter';
import { ownerOf, ownName } from './file-owner';
import type { KeptSounds } from './kept-sounds';
import type { LocalSpeech } from './local-speech';
import { SealedReader, SealedWriter } from './sealed-file';
import { wav } from './transcribe';
import { LIVE_INPUT_RATE, type Leftover, type RecordingView, type SpokenLanguage, TRANSCRIBE_MODEL, type TranscriptStyle } from './types';

export interface Chosen { model: string; style: TranscriptStyle; language: SpokenLanguage }

/** Room that stays free on the disk for everything else. */
const SPARE = 500 * 1024 * 1024;
/** How often that is looked at, in chunks of about a second. */
const LOOK = 15;
/** How long the Keychain may take, for example because it asks the person. Until then the sound waits in memory. */
const KEY_MS = 30_000;
const OPEN_MOST = 12;
/** A window that has a recording is heard at least once a minute, even one in the background. */
const TICK_MS = 5_000;
const QUIET = 18;
const PCM = 2;
/** Google gets this much at once. More words together are written down better, and each request stays far below its limit. */
const CLOUD_MOST = 4 * 60 * LIVE_INPUT_RATE;
/** How long each new try waits when Google does not take a piece for the moment. */
const CLOUD_TRIES = [3_000, 12_000, 30_000];

/** Sound as it came from the page. In memory (`data`), in the file (`at`), or gone after it was written down. */
interface Chunk { from: number; samples: number; piece: number; at: number; data?: Buffer }

interface Recording {
  id: string;
  chosen: Chosen;
  startedAt: number;
  chunks: Chunk[];
  samples: number;
  cutter: Cutter;
  stretches: Stretch[];
  /** One for each stretch that is written down. Empty where nothing was said. */
  words: string[];
  ended: boolean;
  place: RecordingView['place'];
  why?: RecordingView['why'];
  file?: { path: string; sound: Pick<SealedWriter, 'read' | 'close'>; writer?: SealedWriter };
  /** The file has no end, because Lumen ended before or the end could not be written. */
  cut?: boolean;
  /** Seconds of a file from before that do not open. */
  lost?: number;
  stop: AbortController;
  /** The person's yes to sending exactly this recording to Google. Every press has its own. Without one nothing of it leaves the Mac. */
  agreed?: string;
  /** Ends the request to Google that runs now, and nothing else. */
  turn?: AbortController;
  working: boolean;
  error?: string;
  /** The window that has it. Only that one can add to it, end it or delete it, until it lets go or is not heard any more. */
  owner?: string;
  /** The window that let go of it last. */
  past?: string;
  /** Ticks since it was heard. They stand still while the Mac sleeps, so waking up takes nothing away from it. */
  quiet: number;
  reported?: boolean;
}

export interface RecordingOptions {
  paused?: boolean;
  /** Hears once for every recording how it ended. */
  onFinish?: (outcome: string, model: string, ms: number) => void;
  /** Sends one piece to Google. Only for a recording the person has agreed to send. */
  cloud?: (input: { audio: string; mime: 'audio/wav'; style: TranscriptStyle; language: SpokenLanguage }, signal: AbortSignal) => Promise<string>;
  /** Replaced in tests. */
  cloudTries?: readonly number[];
  /** Where a recording goes once its words are in a message. Without it nothing is kept. */
  kept?: Pick<KeptSounds, 'add'>;
  /** Replaced in tests. */
  free?: (folder: string) => number;
  keyMs?: number;
  tickMs?: number;
}

/**
 * Speech that is written down on this Mac while it goes on, however long. The sound goes into an encrypted file as it
 * comes, and only the stretch that is written down is in memory. Without a key or room on the disk nothing is written
 * to it, and the page says so.
 */
export class Recordings {
  private readonly folder: string;
  private readonly open = new Map<string, Recording>();
  /** Left from before and shown to the person, who has not decided yet. */
  private readonly shown = new Set<string>();
  /** Every yes that was taken back. Cancel can arrive before the recording is open again, or even before the yes itself. */
  private readonly takenBack = new Set<string>();
  /** How often the project was told to stay on this Mac. */
  private stayed = 0;
  private readonly timer?: ReturnType<typeof setInterval>;

  constructor(home: string, private readonly speech: Pick<LocalSpeech, 'transcribe' | 'status'>, private readonly key: Pick<AudioKey, 'find' | 'make'>,
    private readonly options: RecordingOptions = {}) {
    this.folder = join(home, 'voice');
    if (options.paused) return;
    this.timer = setInterval(() => { for (const recording of this.open.values()) recording.quiet += 1; }, options.tickMs ?? TICK_MS);
    this.timer.unref();
  }

  private make(id: string, chosen: Chosen): Recording {
    if (this.open.size >= OPEN_MOST) throw new LumenError('voice_busy', 409);
    return { id, chosen, startedAt: Date.now(), chunks: [], samples: 0, cutter: new Cutter(), stretches: [], words: [], ended: false,
      place: 'waiting', stop: new AbortController(), working: false, quiet: 0 };
  }

  private check({ model }: Chosen) {
    if (model === TRANSCRIBE_MODEL && this.options.cloud) return;
    const status = this.speech.status();
    if (!status.supported) throw new LumenError('voice_local_unsupported', 409);
    const found = status.models.find((item) => item.id === model);
    if (!found) throw new LumenError('voice_local_model', 404);
    if (!found.downloaded) throw new LumenError('voice_local_missing', 409);
  }

  start(chosen: Chosen, window = '') {
    this.check(chosen);
    const recording = this.claim(this.make(crypto.randomUUID(), chosen), window);
    this.open.set(recording.id, recording);
    void this.prepare(recording);
    return this.view(recording, 0);
  }

  /** Not waited for: speaking can begin while the Keychain still asks the person. */
  private async prepare(recording: Recording) {
    let late: ReturnType<typeof setTimeout> | undefined;
    try {
      const key = await Promise.race([this.key.make(), new Promise<undefined>((resolve) => { late = setTimeout(() => resolve(undefined), this.options.keyMs ?? KEY_MS); })]);
      if (!this.open.has(recording.id)) return;
      if (!key) return this.toMemory(recording, 'key');
      if (this.full()) return this.toMemory(recording, 'space');
      this.write(recording, key);
    } catch {
      if (this.open.has(recording.id)) this.toMemory(recording, 'key');
    } finally {
      clearTimeout(late);
    }
  }

  private full() {
    ensurePrivateDir(this.folder);
    const free = this.options.free ?? ((folder: string) => { const { bavail, bsize } = statfsSync(folder); return bavail * bsize; });
    return free(this.folder) < SPARE;
  }

  private write(recording: Recording, key: Buffer) {
    const path = join(this.folder, ownName(recording.id, 'sound'));
    try {
      const writer = new SealedWriter(path, key, recording.id);
      recording.file = { path, sound: writer, writer };
      writer.add(Buffer.from(JSON.stringify({ startedAt: recording.startedAt, ...recording.chosen })));
      recording.place = 'disk';
      for (const [index, chunk] of recording.chunks.entries()) this.store(recording, chunk, index + 1);
      if (recording.ended) writer.add(new Uint8Array(), true);
    } catch {
      this.toMemory(recording, 'space');
    }
  }

  /** `number` counts from 1: the first piece says when it began and with which model. */
  private store(recording: Recording, chunk: Chunk, number: number) {
    if (recording.place !== 'disk' || !chunk.data) return;
    chunk.at = recording.file!.writer!.add(chunk.data);
    chunk.piece = number;
    chunk.data = undefined;
  }

  /** From here on nothing more goes to the disk. What is in the file already can still be read. */
  private toMemory(recording: Recording, why: NonNullable<RecordingView['why']>) {
    recording.place = 'memory';
    recording.why = why;
    this.release(recording);
  }

  /** Sound that is only in memory goes as soon as it is written down, so memory stays level. */
  private release(recording: Recording) {
    if (recording.place !== 'memory') return;
    const until = recording.stretches[recording.words.length]?.from ?? recording.stretches.at(-1)?.to ?? 0;
    for (let index = recording.chunks.length - 1; index >= 0; index -= 1) {
      const chunk = recording.chunks[index]!;
      if (chunk.from + chunk.samples > until) continue;
      if (!chunk.data) break;
      chunk.data = undefined;
    }
  }

  /** Whether a window has it now. Another browser cannot see that by itself, so it is decided here. */
  private held({ owner, quiet }: Recording) { return owner !== undefined && quiet < QUIET; }

  private claim(recording: Recording, window: string) {
    if (this.held(recording) && recording.owner !== window) throw new LumenError('voice_recording_elsewhere', 409);
    recording.owner = window;
    recording.quiet = 0;
    // Offered before, and now somebody has it.
    this.shown.delete(recording.id);
    return recording;
  }

  private find(id: string, window: string) {
    const recording = this.open.get(id);
    if (!recording) throw new LumenError('voice_recording_gone', 404);
    return this.claim(recording, window);
  }

  /** The window goes away. What it had can be offered in another one now. */
  letGo(id: string, window = '', yes?: string) {
    if (yes) this.hold(id, yes);
    const recording = this.open.get(id);
    if (recording?.owner !== window) return;
    recording.owner = undefined;
    recording.past = window;
    // Nobody is there to see its words, so no more of it goes to Google.
    this.unsay(recording);
  }

  /** `at` is how much came before this, in samples. What is here already counts once, whatever else came along with it. */
  add(id: string, at: number, sent: Buffer, have: number, window = '') {
    const open = this.open.get(id);
    // The last sound of a window can arrive after its goodbye. It belongs to the recording, but does not make it that window's again.
    const recording = open && open.owner === undefined && open.past === window ? open : this.find(id, window);
    const known = recording.samples - at;
    if (sent.length % PCM || known < 0 || (recording.ended && sent.length > known * PCM)) throw new LumenError('invalid_request');
    const pcm = sent.subarray(known * PCM);
    if (pcm.length) {
      const chunk: Chunk = { from: recording.samples, samples: pcm.length / PCM, piece: 0, at: 0, data: pcm };
      recording.chunks.push(chunk);
      recording.samples += chunk.samples;
      if (recording.place === 'disk') {
        try {
          if (recording.chunks.length % LOOK === 0 && this.full()) this.toMemory(recording, 'space');
          else this.store(recording, chunk, recording.chunks.length);
        } catch {
          this.toMemory(recording, 'space');
        }
      }
      this.cut(recording, pcm);
    }
    return this.view(recording, have);
  }

  private cut(recording: Recording, pcm: Buffer) {
    // A copy, because samples must begin at an even place.
    recording.stretches.push(...recording.cutter.push(new Int16Array(new Uint8Array(pcm).buffer)));
    void this.work(recording);
  }

  /** The person is done speaking. */
  end(id: string, have: number, window = '') {
    const recording = this.find(id, window);
    if (!recording.ended) {
      recording.ended = true;
      const last = recording.cutter.end();
      if (last) recording.stretches.push(last);
      try {
        if (recording.place === 'disk') recording.file!.writer!.add(new Uint8Array(), true);
      } catch {
        // Every word of it is in the file. It only looks as if Lumen had ended early.
        recording.cut = true;
      }
      void this.work(recording);
    }
    return this.view(recording, have);
  }

  look(id: string, have: number, window = '') { return this.view(this.find(id, window), have); }

  /** Once more after a failure, or a recording that was left from before. `more`: the page still has sound that belongs to it. */
  async again(id: string, chosen: Chosen, have: number, window = '', more = false, yes?: string) {
    this.check(chosen);
    if (chosen.model === TRANSCRIBE_MODEL && !yes) throw new LumenError('voice_consent_required', 409);
    const { stayed } = this;
    const recording = this.claim(this.open.get(id) ?? await this.reopen(id, chosen, more), window);
    // Another model takes over what is not written down yet.
    if (recording.chosen.model !== chosen.model) recording.turn?.abort();
    recording.chosen = chosen;
    // Asked now and not before: the Keychain can have taken its time, and the person changed their mind.
    const here = chosen.model === TRANSCRIBE_MODEL && this.stayed !== stayed;
    const over = here || Boolean(yes && this.takenBack.has(yes));
    recording.agreed = over ? undefined : yes;
    // An old yes that comes once more changes nothing, so the reason stays.
    recording.error = here ? 'voice_stays_here' : over ? recording.error : undefined;
    void this.work(recording);
    return this.view(recording, have);
  }

  /** The person takes the yes back. What Google has not got yet stays here. */
  hold(id: string, yes: string) {
    this.takeBack(yes);
    const recording = this.open.get(id);
    if (recording?.agreed === yes) this.unsay(recording);
  }

  /** The same yes counts for nothing any more, also when it is sent once again. */
  private takeBack(yes: string) {
    this.takenBack.add(yes);
    if (this.takenBack.size > 1_000) this.takenBack.delete(this.takenBack.values().next().value!);
  }

  /** Nothing of the project may leave this Mac any more. Every yes ends with it, and the page says why the words stop. */
  stayHere() {
    this.stayed += 1;
    for (const recording of this.open.values()) {
      if (!recording.agreed) continue;
      this.takeBack(recording.agreed);
      this.unsay(recording);
      if (!recording.ended || recording.words.length < recording.stretches.length) recording.error ??= 'voice_stays_here';
    }
  }

  private unsay(recording: Recording) {
    if (recording.chosen.model !== TRANSCRIBE_MODEL) return;
    recording.agreed = undefined;
    recording.turn?.abort();
  }

  private async reopen(id: string, chosen: Chosen, more: boolean) {
    const path = this.left().find((item) => item.id === id)?.path;
    if (!path) throw new LumenError('voice_recording_gone', 404);
    const key = await this.key.find().catch(() => { throw new LumenError('voice_key_closed', 503); });
    const already = this.open.get(id);
    if (already) return already;
    const reader = new SealedReader(path, key, id);
    try {
      const recording = this.make(id, chosen);
      const { found, whole, rest } = reader.pieces();
      if (!found.length) throw new LumenError('voice_recording_damaged', 422);
      recording.file = { path, sound: reader };
      recording.place = 'disk';
      recording.ended = true;
      recording.startedAt = (JSON.parse(reader.read(0, found[0]!.at).toString('utf8')) as { startedAt: number }).startedAt;
      for (const [piece, { at, bytes }] of found.entries()) {
        if (!piece || !bytes) continue;
        recording.chunks.push({ from: recording.samples, samples: bytes / PCM, piece, at });
        recording.samples += bytes / PCM;
        recording.stretches.push(...recording.cutter.push(new Int16Array(new Uint8Array(reader.read(piece, at)).buffer)));
      }
      if (more && !whole) this.carryOn(recording, reader, key!);
      else {
        const last = recording.cutter.end();
        if (last) recording.stretches.push(last);
        recording.cut = !whole;
        // A crash leaves less than one piece behind the last whole one. More than that was changed.
        if (rest / PCM >= LIVE_INPUT_RATE / 2) recording.lost = rest / PCM / LIVE_INPUT_RATE;
      }
      this.open.set(id, recording);
      return recording;
    } catch (error) {
      reader.close();
      throw error;
    }
  }

  /**
   * Lumen started again while somebody was speaking. A file is never written to a second time, so what it holds goes into
   * a new one with a key of its own, and that one takes the rest. The old file goes once the new one is complete.
   */
  private carryOn(recording: Recording, reader: SealedReader, key: Buffer) {
    const old = recording.file!.path;
    const path = join(this.folder, ownName(recording.id, 'sound'));
    const part = join(this.folder, ownName(recording.id, 'part'));
    recording.ended = false;
    let writer: SealedWriter | undefined;
    try {
      if (this.full()) throw new LumenError('voice_recording_damaged', 507);
      rmSync(part, { force: true });
      const made = writer = new SealedWriter(part, key, recording.id);
      made.add(Buffer.from(JSON.stringify({ startedAt: recording.startedAt, ...recording.chosen })));
      const places = recording.chunks.map(({ piece, at }) => made.add(reader.read(piece, at)));
      renameSync(part, path);
      recording.chunks.forEach((chunk, index) => { chunk.piece = index + 1; chunk.at = places[index]!; });
      recording.file = { path, sound: made, writer: made };
    } catch {
      // The old file can still be read. What comes now stays in memory, and the page says so.
      try { writer?.close(); } catch { /* Closed already. */ }
      rmSync(part, { force: true });
      this.toMemory(recording, 'space');
      return;
    }
    reader.close();
    if (old !== path) rmSync(old, { force: true });
  }

  private sound(recording: Recording, { from, to }: Pick<Stretch, 'from' | 'to'>) {
    const parts: Buffer[] = [];
    for (const { from: begins, samples, piece, at, data } of recording.chunks) {
      if (begins >= to) break;
      if (begins + samples <= from) continue;
      const bytes = data ?? (piece ? recording.file?.sound.read(piece, at) : undefined);
      if (!bytes) throw new LumenError('voice_recording_damaged', 422);
      parts.push(bytes.subarray(Math.max(0, from - begins) * PCM, Math.min(samples, to - begins) * PCM));
    }
    return Buffer.concat(parts);
  }

  /** Writes down what is waiting, one stretch after the other. A failure stops it, and the sound stays. */
  private async work(recording: Recording) {
    const cloud = () => recording.chosen.model === TRANSCRIBE_MODEL;
    if (recording.working || (cloud() && !recording.agreed)) return;
    recording.working = true;
    const { signal } = recording.turn = new AbortController();
    try {
      while (!signal.aborted && !recording.error && !recording.stop.signal.aborted && recording.words.length < recording.stretches.length) {
        const stretch = recording.stretches[recording.words.length]!;
        if (cloud()) await this.send(recording, signal);
        else recording.words.push(stretch.quiet ? '' : await this.transcribe(recording, stretch));
        this.release(recording);
      }
    } catch (error) {
      if (!recording.stop.signal.aborted && !signal.aborted) recording.error = error instanceof LumenError ? error.code : 'voice_local_failed';
    } finally {
      recording.working = false;
    }
    // It was stopped, and asked for again before the last request had ended.
    if (signal.aborted && (recording.agreed || !cloud()) && !recording.stop.signal.aborted) return void this.work(recording);
    const written = recording.ended && recording.words.length === recording.stretches.length;
    if (recording.error || (written && !recording.stop.signal.aborted)) this.report(recording, recording.error ?? 'accepted');
  }

  private async transcribe(recording: Recording, stretch: Stretch) {
    const { model, style, language } = recording.chosen;
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.speech.transcribe(model, this.sound(recording, stretch), { style, language }, recording.stop.signal);
      } catch (error) {
        const code = error instanceof LumenError ? error.code : '';
        if (code === 'voice_no_speech') return '';
        // An engine that ended by itself is started again once.
        if (code !== 'voice_local_failed' || attempt || recording.stop.signal.aborted) throw error;
      }
    }
  }

  /** As many of the waiting stretches as go into one request. They count as written down together, or not at all. */
  private async send(recording: Recording, turn: AbortSignal) {
    const first = recording.words.length;
    let count = 1;
    const { from } = recording.stretches[first]!;
    while (recording.stretches[first + count] && recording.stretches[first + count]!.to - from <= CLOUD_MOST) count += 1;
    const taken = recording.stretches.slice(first, first + count);
    const { style, language } = recording.chosen;
    const signal = AbortSignal.any([recording.stop.signal, turn]);
    const tries = this.options.cloudTries ?? CLOUD_TRIES;
    let text = '';
    for (let attempt = 0; taken.some(({ quiet }) => !quiet); attempt += 1) {
      // Looked at again before every single request. A window that is not heard any more says no yes either.
      if (!recording.agreed || !this.held(recording)) this.unsay(recording);
      signal.throwIfAborted();
      try {
        const audio = wav(this.sound(recording, { from, to: taken.at(-1)!.to })).toString('base64');
        text = await this.options.cloud!({ audio, mime: 'audio/wav', style, language }, signal);
        break;
      } catch (error) {
        const code = error instanceof LumenError ? error.code : '';
        if (code === 'voice_no_speech') break;
        if (signal.aborted || attempt >= tries.length || !['provider_rate_limited', 'provider_error', 'provider_timeout'].includes(code)) throw error;
        await sleep(tries[attempt], undefined, { signal });
      }
    }
    recording.words.push(text, ...taken.slice(1).map(() => ''));
  }

  private report(recording: Recording, outcome: string) {
    if (recording.reported) return;
    recording.reported = true;
    this.options.onFinish?.(outcome, recording.chosen.model, Date.now() - recording.startedAt);
  }

  private view(recording: Recording, have: number): RecordingView {
    const { id, words, ended, stretches, error, samples, place, why, lost } = recording;
    const done = ended && words.length === stretches.length;
    const seconds = samples / LIVE_INPUT_RATE;
    return {
      id, place, why, error, seconds, lost,
      state: error ? 'failed' : done ? 'done' : ended ? 'writing' : 'open',
      words: words.slice(have).map(redactStoredText), have: words.length,
      written: (stretches[words.length - 1]?.to ?? 0) / LIVE_INPUT_RATE,
      // All of it, so a secret that was cut in two is found too.
      ...(done ? { text: redactStoredText(words.filter(Boolean).join(' ')) } : {}),
    };
  }

  private left() {
    if (this.options.paused) return [];
    let names: string[];
    try {
      names = readdirSync(this.folder);
    } catch {
      return [];
    }
    return names.flatMap((name) => {
      const owner = ownerOf(name);
      if (!owner || this.open.has(owner.id)) return [];
      const path = join(this.folder, name);
      const info = statSync(path, { throwIfNoEntry: false });
      if (!info?.isFile() || owner.others(info.mtimeMs)) return [];
      // One that was still being put together. What it was made from is there.
      if (owner.kind === 'part') { rmSync(path, { force: true }); return []; }
      return [{ id: owner.id, path, at: info.birthtimeMs || info.mtimeMs, changed: info.mtimeMs, bytes: info.size, seconds: info.size / PCM / LIVE_INPUT_RATE }];
      // A crash while one was carried on leaves two of it. The newer one holds everything the older one does.
    }).sort((a, b) => b.changed - a.changed);
  }

  /**
   * Recordings whose words never reached a message: Lumen or its window ended before. Asks the Keychain nothing, so the
   * length comes from the size of the file. One that a window still has is not among them.
   */
  leftovers(): Leftover[] {
    const files = this.left().filter(({ id }, index, all) => all.findIndex((item) => item.id === id) === index);
    // Too short to hold a word.
    for (const { path, seconds } of files) if (seconds < 0.5) rmSync(path, { force: true });
    for (const recording of [...this.open.values()]) if (!this.held(recording) && recording.samples < LIVE_INPUT_RATE / 2) this.remove(recording.id);
    return [
      ...files.filter(({ seconds }) => seconds >= 0.5).map(({ id, at, seconds, bytes }) => ({ id, at, seconds, open: false, bytes })),
      ...[...this.open.values()].filter((recording) => !this.held(recording) && recording.samples >= LIVE_INPUT_RATE / 2)
        .map(({ id, startedAt, samples, file }) => ({ id, at: startedAt, seconds: samples / LIVE_INPUT_RATE, open: true, bytes: file && statSync(file.path, { throwIfNoEntry: false })?.size || 0 })),
    ].sort((a, b) => a.at - b.at);
  }

  /** Deletes all of these. One that a window has now is not among them: the person sees it there. */
  removeLeft() {
    const left = this.leftovers();
    for (const { id } of left) this.remove(id);
    return left.length;
  }

  /** Something is spoken or written down, or the person was asked about one and has not answered. */
  get waiting() {
    return [...this.open.values()].some((recording) => this.held(recording) || recording.samples >= LIVE_INPUT_RATE / 2) || (this.shown.size > 0 && this.left().some(({ id }) => this.shown.has(id)));
  }

  /** In how many milliseconds a recording that another window has now could be left. Undefined when there is none. */
  later(window = '') {
    const others = [...this.open.values()].filter((recording) => this.held(recording) && recording.owner !== window);
    return others.length ? Math.min(...others.map(({ quiet }) => QUIET + 1 - quiet)) * (this.options.tickMs ?? TICK_MS) : undefined;
  }

  /** The person sees it. Offered once: when Lumen ends it goes to the recordings that are kept, or away where none are. */
  offer(id: string) {
    const recording = this.open.get(id);
    if (recording && this.held(recording)) throw new LumenError('voice_recording_elsewhere', 409);
    if (recording || this.left().some((item) => item.id === id)) this.shown.add(id);
  }

  /** Its words are in a message. The sound stays, encrypted, when all of it is on the disk and the person wants that. */
  keep(id: string, window = '') {
    const recording = this.find(id, window);
    const whole = recording.place === 'disk' && recording.ended && recording.words.length === recording.stretches.length;
    if (whole && this.options.kept) {
      this.open.delete(id);
      this.shown.delete(id);
      this.shut(recording);
      return this.adopt({ id, path: recording.file!.path, at: recording.startedAt, seconds: recording.samples / LIVE_INPUT_RATE, cut: recording.cut });
    }
    this.remove(id, window);
    return false;
  }

  /** Deleted only where the person wants none kept. When it cannot be moved it stays, and the next start offers it. */
  private adopt({ path, ...item }: { id: string; path: string; at: number; seconds: number; cut?: boolean }) {
    try {
      const kept = Boolean(this.options.kept?.add(path, item));
      // Without this one when none are kept, and without an older copy of it in any case.
      this.wipe(item.id);
      return kept;
    } catch {
      // It stays where it is.
    }
    return false;
  }

  /** Nobody wants it. The sound is gone after this. */
  remove(id: string, window = '') {
    const recording = this.open.get(id);
    if (recording) this.claim(recording, window);
    this.shown.delete(id);
    if (!recording) return this.wipe(id);
    this.open.delete(id);
    const finished = recording.ended && recording.words.length === recording.stretches.length;
    recording.stop.abort();
    if (!finished) this.report(recording, 'cancelled');
    recording.chunks = [];
    this.shut(recording);
    if (recording.file) rmSync(recording.file.path, { force: true });
    this.wipe(id);
  }

  /** Every file of a recording that nobody has open. */
  private wipe(id: string) {
    for (const item of this.left()) if (item.id === id) rmSync(item.path, { force: true });
  }

  private shut(recording: Recording) {
    try {
      recording.file?.sound.close();
    } catch {
      // Closed already.
    }
  }

  /** Lumen ends. What is not in a message yet stays in its file for the next start. */
  close() {
    clearInterval(this.timer);
    for (const recording of this.open.values()) {
      recording.stop.abort();
      this.shut(recording);
    }
    this.open.clear();
    // Lumen ended before it did, so nobody can say whether the end of it is there.
    for (const { id, path, at, seconds } of this.left()) if (this.shown.has(id)) this.adopt({ id, path, at, seconds, cut: true });
    this.shown.clear();
  }
}
