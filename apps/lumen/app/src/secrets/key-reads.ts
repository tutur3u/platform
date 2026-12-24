import { LumenError } from '../errors';
import { keychainUnavailable, keyDenied } from './store-errors';

/**
 * Who a key is read for. `person`: someone asked for it just now, so the system may show
 * its prompt. `again`: the same after they had refused it, and it says nothing about background
 * work. `background`: nobody is waiting, so only a key that needs no question is used.
 */
export type KeyUse = 'person' | 'again' | 'background';

/**
 * What this run knows of one saved key: not read yet, being read, waiting so long that the
 * system must be asking the person, read, refused by the person, the keychain did not answer,
 * no entry was there, or the save of it failed. Never a value.
 */
export type KeyAccess = 'unread' | 'reading' | 'asking' | 'read' | 'denied' | 'unavailable' | 'gone' | 'unsaved';

/**
 * How long a read goes on before it counts as `asking`. Nothing tells whether the system shows its
 * prompt, but a read without one is over well before this.
 */
export const ASKING_MS = 3_000;

/** `Bun.secrets` codes for a prompt that was refused or closed. Its messages are never used. */
const REFUSED = ['ERR_SECRETS_USER_CANCELED', 'ERR_SECRETS_AUTH_FAILED', 'ERR_SECRETS_ACCESS_DENIED'];
export const refused = (error: unknown) => REFUSED.includes(String((error as { code?: unknown } | null)?.code));

interface Kept {
  /** The keychain account the key was read from. It names one save, so another save's key never matches. */
  account: string;
  access: Exclude<KeyAccess, 'asking'>;
  /** When the read began. */
  since?: number;
  value?: string;
  reading?: Promise<string | null>;
  /** Why the last read gave no answer, in Lumen's own words. */
  problem?: LumenError;
}

/**
 * The keys read from the system keychain in this run, in memory only. A read can make the
 * system ask for a password, so each saved key is read once: requests that come
 * while it is being read share that read, and a refusal is remembered. A key is kept under the
 * account of the save it came from, which every caller takes from the record on disk, so a key
 * replaced or removed by any process is dropped the next time it is asked about. The fields are
 * private at run time as well, so printing or serializing a store shows no key.
 */
export class KeyReads {
  readonly #kept = new Map<string, Kept>();

  /** `asksOnce`: requests come from a program, which may try again at once, so a keychain that did not give a key is not asked again. */
  constructor(readonly asksOnce = false, private readonly now = () => performance.now()) {}

  #of(name: string, account: string) {
    const kept = this.#kept.get(name);
    if (!kept || kept.account === account) return kept;
    this.#kept.delete(name);
    return undefined;
  }

  /** The key read from `account` in this run, or null. Reads nothing. */
  value(name: string, account: string) {
    return this.#of(name, account)?.value ?? null;
  }

  access(name: string, account: string): KeyAccess {
    const kept = this.#of(name, account);
    if (kept?.access === 'reading' && this.now() - kept.since! >= ASKING_MS) return 'asking';
    return kept?.access ?? 'unread';
  }

  /**
   * The key at `account`: the one kept, the read already going on, or `load`, which may raise a prompt.
   * `saving`: a key change is running, so an entry that is not there yet may come, and its absence is not kept.
   */
  read(name: string, account: string, load: () => Promise<string | null>, saving = false): Promise<string | null> {
    const kept = this.#of(name, account);
    if (kept?.value) return Promise.resolve(kept.value);
    if (kept?.reading) return kept.reading;
    if (this.asksOnce && kept?.problem) return Promise.reject(kept.problem);
    const next: Kept = { account, access: 'reading', since: this.now() };
    this.#kept.set(name, next);
    next.reading = (async () => {
      try {
        const value = (await load()) || null;
        next.access = value ? 'read' : saving ? 'unread' : 'gone';
        // Forgotten meanwhile: the key is not kept, and the caller checks that it is still the saved one.
        if (value && this.#kept.get(name) === next) next.value = value;
        return value;
      } catch (error) {
        next.access = refused(error) ? 'denied' : 'unavailable';
        // The keychain's own error goes no further: only what it means.
        next.problem = error instanceof LumenError ? error : refused(error) ? keyDenied() : keychainUnavailable();
        throw next.problem;
      } finally {
        next.reading = undefined;
      }
    })();
    return next.reading;
  }

  /** Keeps the key a quiet read found at `account`. What a person's request does with it at that moment goes first. */
  keep(name: string, account: string, value: string) {
    if (!this.#of(name, account)?.reading) this.#kept.set(name, { account, access: 'read', value });
  }

  /** The keychain did not confirm storing the key at `account`. */
  unsaved(name: string, account: string) {
    this.#kept.set(name, { account, access: 'unsaved' });
  }

  forget(name: string) {
    this.#kept.delete(name);
  }
}
