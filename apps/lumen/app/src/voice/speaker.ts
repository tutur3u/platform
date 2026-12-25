import { lstatSync, mkdtempSync, readdirSync, rmdirSync, rmSync, unlinkSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { LumenError } from '../errors';
import type { ReadingLanguage, ReadingVoice } from './read-aloud';
import { isSilent } from './word-times';

/** Part of macOS, with the voices installed on it. */
const SAY = '/usr/bin/say';
/** Sound effects and singing that macOS lists as voices. */
const NOVELTY = new Set(['Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos', 'Good News', 'Jester', 'Organ', 'Superstar', 'Trinoids', 'Whisper', 'Wobble', 'Zarvox']);
const PREFERRED = /^(?:Samantha|Linh)\b/;

/** Identifier, name and language of every voice on this Mac. `say -v ?` leaves out who made a voice. */
const LIST = `ObjC.import('AppKit');
const kit = $.NSSpeechSynthesizer;
JSON.stringify(ObjC.deepUnwrap(kit.availableVoices).map((id) => {
  const voice = ObjC.deepUnwrap(kit.attributesForVoice(id));
  return [id, voice.VoiceName, voice.VoiceLocaleIdentifier];
}))`;
const listed = z.array(z.array(z.unknown()));
/** Asking takes up to a few seconds. An older list still serves, while a new one is on its way. */
const LIST_MS = 30_000;
/** A minute of speech takes about a second to make. */
const SAY_MS = 30_000;
/** Words that every voice of the language can say. */
const KNOWN: Record<ReadingLanguage, string> = { en: 'One two three', vi: 'Một hai ba' };

/** `lumen-read-<process>-<six>`. Build 59 left out the process. */
const FOLDER = /^lumen-read-(?:(\d{1,10})-)?[A-Za-z0-9]{6}$/;
const FILE = 'speech.wav';
/** A sound stands on the disk for seconds. Without a process in its name, only one this old is surely left over. */
const LEFT_MS = 60 * 60_000;
function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Removes the sound that a Lumen left when it ended without closing. It takes only this person's own folders with
 * exactly the name made here, whose Lumen is gone. It follows no link, and removes one file and the empty folder:
 * a folder that holds anything else stays.
 */
export function removeLeftSounds(parent: string) {
  let names: string[];
  try {
    names = readdirSync(parent);
  } catch {
    return;
  }
  for (const name of names) {
    const match = FOLDER.exec(name);
    if (!match) continue;
    const folder = join(parent, name);
    try {
      const found = lstatSync(folder);
      if (!found.isDirectory() || found.uid !== process.getuid?.()) continue;
      if (match[1] ? running(Number(match[1])) : Date.now() - found.mtimeMs < LEFT_MS) continue;
      const inside = readdirSync(folder);
      if (inside.some((item) => item !== FILE)) continue;
      if (inside.length) unlinkSync(join(folder, FILE));
      rmdirSync(folder);
    } catch {
      // Gone already, or not ours to remove. Neither may stop Lumen from starting.
    }
  }
}

/**
 * Tags such as <break time="9s"/> and [[…]] are commands to `say`, also with a space after the `<`.
 * They become plain words, and a `<` between two spaces is said. It stays only where no tag can start: "3 < 5", "<=" and "<-".
 */
export const plainForSay = (text: string, language: ReadingLanguage) => text.replace(/\[\[|\]\]/g, '  ')
  .replace(/(\s)?<(?!\s*[\d=-])(?=(\s)?)/g, (_, before = '', after) => before && after ? `${before}${language === 'vi' ? 'nhỏ hơn' : 'less than'}` : `${before} `);

interface AppleVoice extends ReadingVoice { id: string }

/**
 * The English and Vietnamese voices made by Apple, the usual one of each first. Other makers
 * can add voices to macOS, and nobody here can say what those do with the text.
 */
export function appleVoices(list: string): AppleVoice[] {
  const voices = new Map<string, AppleVoice>();
  for (const [id, name, locale] of listed.parse(JSON.parse(list))) {
    if (typeof id !== 'string' || typeof name !== 'string' || typeof locale !== 'string') continue;
    const language = /^(en|vi)(?![a-z])/i.exec(locale)?.[1]?.toLowerCase() as ReadingLanguage | undefined;
    if (language && id.startsWith('com.apple.') && !NOVELTY.has(name) && !voices.has(name)) voices.set(name, { id, name, language });
  }
  return [...voices.values()].sort((a, b) => Number(PREFERRED.test(b.name)) - Number(PREFERRED.test(a.name)));
}

export interface SpeakerOptions {
  supported?: boolean;
  /** Stands in for `say`: given its arguments, returns the whole command. */
  command?: (args: string[]) => string[];
  /** Stands in for asking macOS which voices it has. */
  list?: string[];
  /** Where the sound stands for the moment between `say` and the page. */
  folder?: string;
}

/**
 * Turns text into sound with Apple's voices on this Mac, for the page to play. Lumen itself
 * plays nothing, so the page can pause anywhere. The text goes to `say` through a pipe. `say`
 * can only write to a file, which stands in a private folder until it has been read.
 */
export class Speaker {
  readonly supported: boolean;
  private known?: { voices: AppleVoice[]; at: number };
  private asking?: Promise<AppleVoice[]>;
  private before: Promise<unknown> = Promise.resolve();
  private readonly closed = new AbortController();
  private readonly command: (args: string[]) => string[];
  private readonly list: string[];
  private readonly folder: string;
  /** The folder of the sound that is being made. */
  private making?: string;

  constructor(options: SpeakerOptions = {}) {
    this.supported = options.supported ?? process.platform === 'darwin';
    this.command = options.command ?? ((args) => [SAY, ...args]);
    this.list = options.list ?? ['/usr/bin/osascript', '-l', 'JavaScript', '-e', LIST];
    this.folder = options.folder ?? tmpdir();
    if (this.supported) removeLeftSounds(this.folder);
  }

  /** Asks ahead of the first message, so that it starts sooner. */
  prepare() {
    if (this.supported && !this.known) void this.apple();
  }

  /** Read each time: a voice can be added in System Settings while Lumen runs. */
  async voices(): Promise<ReadingVoice[]> {
    return (await this.apple()).map(({ name, language }) => ({ name, language }));
  }

  private apple() {
    return this.asking ??= this.ask().finally(() => { this.asking = undefined; });
  }

  private async ask() {
    if (!this.supported) return [];
    try {
      const child = Bun.spawn(this.list, { stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: 10_000 });
      const voices = appleVoices(await new Response(child.stdout).text());
      this.known = { voices, at: Date.now() };
      return voices;
    } catch {
      return [];
    }
  }

  /** The text as a WAV file. One at a time: the page asks for the next paragraph while it plays one. */
  sound(text: string, language: ReadingLanguage, chosen: string, signal?: AbortSignal) {
    const stop = AbortSignal.any([this.closed.signal, ...(signal ? [signal] : [])]);
    const made = this.before.then(() => this.make(text, language, chosen, stop));
    this.before = made.catch(() => {});
    return made;
  }

  private async make(text: string, language: ReadingLanguage, chosen: string, signal: AbortSignal): Promise<Buffer> {
    if (!this.supported) throw new LumenError('voice_read_unsupported', 409);
    if (signal.aborted) throw new LumenError('cancelled', 499);
    // `say` uses another voice without a word when it does not know the one it is given.
    const speaking = (all: AppleVoice[]) => all.filter((voice) => voice.language === language);
    let voices = speaking(this.known?.voices ?? []);
    if (!voices.length) voices = speaking(await this.apple());
    else if (Date.now() - this.known!.at > LIST_MS) void this.apple();
    const voice = voices.find((item) => item.name === chosen) ?? voices[0];
    if (!voice) throw new LumenError(language === 'vi' ? 'voice_read_vi' : 'voice_read_en', 409);
    const sound = await this.say(voice.id, text, language, signal);
    // A voice is also silent when the text is in a script it cannot say. Only when it cannot say known words either is there no sound here.
    if (isSilent(sound) && isSilent(await this.say(voice.id, KNOWN[language], language, signal))) throw new LumenError('voice_read_silent', 502);
    return sound;
  }

  private async say(id: string, text: string, language: ReadingLanguage, signal: AbortSignal): Promise<Buffer> {
    if (signal.aborted) throw new LumenError('cancelled', 499);
    // Only its owner can open a folder made this way. At once, so that there is no moment in which `close` misses it.
    const folder = mkdtempSync(join(this.folder, `lumen-read-${process.pid}-`));
    this.making = folder;
    try {
      const file = join(folder, FILE);
      const child = Bun.spawn(this.command(['-v', id, '--file-format=WAVE', '--data-format=LEI16@22050', '-o', file, '-f', '-']), {
        stdin: new Blob([plainForSay(text, language)]), stdout: 'ignore', stderr: 'ignore', timeout: SAY_MS, killSignal: 'SIGKILL', signal,
      });
      const code = await child.exited;
      if (signal.aborted) throw new LumenError('cancelled', 499);
      const sound = code === 0 ? await readFile(file).catch(() => undefined) : undefined;
      if (!sound?.length) throw new LumenError('voice_read_failed', 502);
      return sound;
    } finally {
      this.making = undefined;
      rmSync(folder, { recursive: true, force: true });
    }
  }

  /** Lumen may end right after this, so nothing here waits. */
  close() {
    this.closed.abort();
    try {
      if (this.making) rmSync(this.making, { recursive: true, force: true });
    } catch {
      // The rest of Lumen still has to close. The next start removes this folder.
    }
  }
}
