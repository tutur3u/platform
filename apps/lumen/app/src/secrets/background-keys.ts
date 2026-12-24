import { createHmac, timingSafeEqual } from 'node:crypto';
import { closeSync, fstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { writePrivateFile } from '../server/token';
import type { KeyReads } from './key-reads';
import { KEYCHAIN_SERVICE } from './pending-removals';
import { errorCode, openPlain } from './plain-file';
import type { QuietKeychain } from './quiet-keychain';
import { keyWaiting } from './store-errors';

/** Whether background work may read a key by itself: allowed before, not decided, or ended by the person. */
export type BackgroundUse = 'allowed' | 'ask' | 'withdrawn';

/** One allowed key: its keychain entry, the program it was allowed for, and the proof that a program with the key wrote this. */
interface Allowed { account: string; identity: string; seal: string }
interface Choices { allowed: Record<string, Allowed>; withdrawn: string[] }

const HEX = /^[0-9a-f]{64}$/;
const MAX_BYTES = 256_000;
/** After a locked keychain or one that did not answer, background work looks again this much later. */
const AGAIN_MS = 60_000;

const providerOf = (name: string) => name.split('.')[0]!;
/** One way: neither the key nor a part of it can be read back. */
const sealOf = (value: string, account: string, identity: string) =>
  createHmac('sha256', value).update(['lumen background key 1', account, identity].join('\n')).digest('hex');

/** Exactly what `write` makes; anything else is null. */
function parsed(text: string): Choices | null {
  try {
    const { allowed, withdrawn, ...rest } = JSON.parse(text) as { allowed?: unknown; withdrawn?: unknown };
    if (Object.keys(rest).length || !allowed || typeof allowed !== 'object' || Array.isArray(allowed) || !Array.isArray(withdrawn)) return null;
    if (!withdrawn.every((item) => typeof item === 'string')) return null;
    for (const item of Object.values(allowed as Record<string, Partial<Allowed> | null>)) {
      if (![item?.account, item?.identity, item?.seal].every((field) => typeof field === 'string') || !HEX.test(item!.identity!) || !HEX.test(item!.seal!)) return null;
    }
    return { allowed: { ...(allowed as Record<string, Allowed>) }, withdrawn: withdrawn as string[] };
  } catch {
    return null;
  }
}

/**
 * The keys that background work may read by itself after a restart, in `key-allowed.json` of the data folder that
 * keeps them. The file never holds a key. An entry counts for one save of one key and for one signing identity, and
 * only when its seal fits the key that was read, so a file somebody else wrote allows nothing. It decides nothing for
 * macOS, which gives the key to the programs it always gave it to, and it starts no work: whether anything is sent is
 * up to the settings of that work.
 *
 * Without a `QuietKeychain`, in every build that is not signed with a fixed identity, the file is neither read nor
 * written, and a key serves background work once a person's request has read it in this run.
 */
export class BackgroundKeys {
  private readonly path: string;
  private readonly running = new Map<string, Promise<string>>();
  /** When background work may look for a key again, by keychain account. */
  private readonly later = new Map<string, number>();

  constructor(
    dir: string,
    /** Those whose keys background work uses at all. For any other nothing is recorded, offered or read. */
    private readonly providers: readonly string[],
    private readonly reads: KeyReads,
    private readonly keychain: QuietKeychain | null,
    /** The keychain account of the key saved under a name now, or null. */
    private readonly accountOf: (name: string) => string | null,
    private readonly now: () => number = Date.now
  ) {
    this.path = join(dir, 'key-allowed.json');
  }

  private serves(name: string) { return this.providers.includes(providerOf(name)); }

  /** Null when the file is damaged or not this person's own private one: then nothing it says counts. */
  private choices(): Choices | null {
    let file: number;
    try {
      file = openPlain(this.path);
    } catch (error) {
      return errorCode(error) === 'ENOENT' ? { allowed: {}, withdrawn: [] } : null;
    }
    try {
      const info = fstatSync(file);
      if (!info.isFile() || info.size > MAX_BYTES || info.uid !== process.getuid?.() || info.mode & 0o077) return null;
      return parsed(readFileSync(file, 'utf8'));
    } catch {
      return null;
    } finally {
      closeSync(file);
    }
  }

  /** Changes the file. When it could not be read, every provider counts as withdrawn, because one of them may have been. */
  private change(edit: (choices: Choices) => void) {
    const choices = this.choices() ?? { allowed: {}, withdrawn: [...this.providers] };
    edit(choices);
    for (const [name, { account }] of Object.entries(choices.allowed)) if (this.accountOf(name) !== account) delete choices.allowed[name];
    writePrivateFile(this.path, `${JSON.stringify(choices)}\n`);
  }

  /** What is recorded for the key saved under `name`; null when nothing can be: no such key, one that background work never uses, or a build that keeps no choice. */
  state(name: string): BackgroundUse | null {
    if (!this.keychain || !this.serves(name)) return null;
    const account = this.accountOf(name);
    if (!account) return null;
    const choices = this.choices();
    if (!choices || choices.withdrawn.includes(providerOf(name))) return 'withdrawn';
    const found = Object.hasOwn(choices.allowed, name) ? choices.allowed[name] : undefined;
    return found?.account === account && found.identity === this.keychain.identity ? 'allowed' : 'ask';
  }

  private remember(name: string, value: string, account: string) {
    const { identity } = this.keychain!;
    this.change((choices) => {
      choices.withdrawn = choices.withdrawn.filter((item) => item !== providerOf(name));
      choices.allowed[name] = { account, identity, seal: sealOf(value, account, identity) };
    });
    this.later.delete(account);
  }

  /** The account of `name` when `value` is the key a person's request read from it. */
  private accountWith(name: string, value: string) {
    const account = this.keychain && this.serves(name) ? this.accountOf(name) : null;
    return account && this.reads.value(name, account) === value ? account : null;
  }

  /** A person's own request read the key. That allows background work to read it, unless they ended that before. */
  used(name: string, value: string) {
    try {
      const account = this.accountWith(name, value);
      if (account && this.state(name) === 'ask') this.remember(name, value, account);
    } catch {
      // The request goes on. Background work waits for the next one.
    }
  }

  /** The person allows it in so many words, also after they had ended it. */
  allow(name: string, value: string) {
    const account = this.accountWith(name, value);
    if (account) this.remember(name, value, account);
  }

  /** Ends it for every key of `provider`, from the next request on. Requests the person makes still work. */
  withdraw(provider: string) {
    if (!this.keychain) throw new LumenError('invalid_request');
    this.change((choices) => {
      for (const name of Object.keys(choices.allowed)) if (providerOf(name) === provider) delete choices.allowed[name];
      choices.withdrawn = [...new Set([...choices.withdrawn, provider])];
    });
  }

  /** Asked right before background work sends the key saved under `name`: the person may have ended that since it was read. */
  checkNotEnded(name: string) {
    if (this.state(name) === 'withdrawn') throw keyWaiting();
  }

  private forget(name: string) {
    try {
      this.change((choices) => { delete choices.allowed[name]; });
    } catch {
      // It stays recorded, and macOS or the seal refuses it again.
    }
  }

  /** Whether background work has to wait for a person before it can use the key saved under `name`. Reads no key and shows no window. */
  waits(name: string) {
    const account = this.accountOf(name);
    if (!account) return false;
    if (!this.serves(name)) return true;
    const access = this.reads.access(name, account);
    const state = this.state(name);
    if (state === 'withdrawn') return true;
    // Read for something else, such as after a refusal: that is no yes to background work.
    if (access === 'read') return state === 'ask';
    if (state !== 'allowed' || !['unread', 'unavailable'].includes(access)) return true;
    const later = this.later.get(account);
    if (later === undefined) return false;
    if (this.now() < later) return true;
    if (this.keychain!.locked() === false) return false;
    this.later.set(account, this.now() + AGAIN_MS);
    return true;
  }

  /**
   * The key saved under `name` for background work, when that is allowed: the one a request of this run read, or the
   * one the keychain gives without a window. Throws `key_waiting` otherwise, and never says that a key is gone.
   */
  async read(name: string, account: string): Promise<string> {
    if (this.waits(name)) throw keyWaiting();
    const kept = this.reads.value(name, account);
    if (kept) return kept;
    const running = this.running.get(account);
    if (running) return running;
    const read = this.look(name, account).finally(() => this.running.delete(account));
    this.running.set(account, read);
    return read;
  }

  private async look(name: string, account: string) {
    const answer = await this.keychain!.quiet({ service: KEYCHAIN_SERVICE, name: account });
    if ('waits' in answer) {
      if (answer.waits !== 'busy') this.later.set(account, this.now() + AGAIN_MS);
      if (answer.waits === 'refused') this.forget(name);
      throw keyWaiting();
    }
    // Ended or replaced while the keychain answered.
    const entry = this.state(name) === 'allowed' ? this.choices()?.allowed[name] : undefined;
    if (entry?.account !== account) throw keyWaiting();
    if (!timingSafeEqual(Buffer.from(entry.seal, 'hex'), Buffer.from(sealOf(answer.value, account, entry.identity), 'hex'))) {
      this.forget(name);
      throw keyWaiting();
    }
    this.later.delete(account);
    this.reads.keep(name, account, answer.value);
    return answer.value;
  }
}
