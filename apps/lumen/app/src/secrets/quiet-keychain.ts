import { AsyncLocalStorage } from 'node:async_hooks';
import type { Keychain } from './keychain-access';
import { refused } from './key-reads';
import type { MacKeychain } from './mac-keychain';
import { keychainUnavailable } from './store-errors';

type Query = Parameters<Keychain['get']>[0];

/** What macOS answers in place of a window. */
const WINDOWLESS = ['ERR_SECRETS_INTERACTION_NOT_ALLOWED', 'ERR_SECRETS_INTERACTION_REQUIRED'];
const wouldAsk = (error: unknown) => refused(error) || WINDOWLESS.includes(String((error as { code?: unknown } | null)?.code));

/** macOS keeps a keychain open for about 5 seconds after a call. */
const LOUD_MS = 10_000;

const unattended = new AsyncLocalStorage<true>();
/** Runs work nobody is waiting for that also changes keys. In a signed Lumen no keychain call it makes raises a window. */
export const withoutWindows = <T>(run: () => T) => unattended.run(true, run);

/** `locked` and `busy` pass by themselves. `refused`: macOS would have asked, or has no such entry. */
export type QuietAnswer = { value: string } | { waits: 'locked' | 'busy' | 'refused' | 'failed' };

/**
 * The system keychain of a signed Lumen that runs as a service. A person's request works as ever and may
 * raise a window. `quiet` reads for background work and can raise none.
 *
 * macOS has one switch for the windows of a whole process. Whether a call may show the window that unlocks
 * the keychain is settled each time macOS opens the keychain, which it then keeps open for some seconds. So
 * the switch is off from the first use on, and on only while a person's request runs and the keychain is
 * already unlocked. No quiet read runs at that time or shortly after. The window that unlocks it is shown by
 * another process, which ends by itself. When that one did not unlock it, the request ends there: tried here,
 * it would raise a second window that nothing ends.
 */
export class QuietKeychain implements Keychain {
  private people = 0;
  private reading: Promise<unknown> | undefined;
  private unlocking: Promise<unknown> | undefined;
  /** Whether the windows were surely off at the first use. If not, this run makes no quiet read. */
  private opened: 'quiet' | 'loud' | undefined;
  /** Until then macOS may still use the keychain as a person's request opened it, with windows. */
  private loudUntil = 0;

  /** `now` in milliseconds, of a clock that never goes back. */
  constructor(private readonly system: Keychain, private readonly mac: MacKeychain, private readonly now: () => number = () => performance.now()) {}

  get identity() { return this.mac.identity; }

  get(query: Query) { return this.asked(() => this.system.get(query)); }
  set(entry: Parameters<Keychain['set']>[0]) { return this.asked(() => this.system.set(entry)); }
  delete(query: Query) { return this.asked(() => this.system.delete(query)); }

  /** Whether the keychain is locked; null when that cannot be told. Shows no window. */
  locked() {
    this.opened ??= this.mac.windows(false) ? 'quiet' : 'loud';
    return this.mac.locked();
  }

  private async asked<T>(run: () => Promise<T>) {
    if (unattended.getStore()) return this.alone(run);
    while (this.reading) await this.reading.catch(() => {});
    const locked = this.locked();
    this.people += 1;
    try {
      if (locked && !(await (this.unlocking ??= this.mac.unlock().catch(() => false).finally(() => { this.unlocking = undefined; })))) throw keychainUnavailable();
      if (this.locked()) throw keychainUnavailable();
      this.mac.windows(true);
      try {
        return await run();
      } finally {
        this.loudUntil = this.now() + LOUD_MS;
      }
    } catch (error) {
      // Still locked: nothing was said about this key, so it does not count as refused.
      if (refused(error) && this.mac.locked()) throw keychainUnavailable();
      throw error;
    } finally {
      this.people -= 1;
      if (!this.people) this.mac.windows(false);
    }
  }

  /** Runs one keychain call with the windows off and no other call beside it. Fails when that cannot be made sure. */
  private async alone<T>(run: () => Promise<T>): Promise<T> {
    while (this.reading) await this.reading.catch(() => {});
    if (this.loud || this.locked() !== false || this.opened !== 'quiet' || !this.mac.windows(false)) throw keychainUnavailable();
    const call = run();
    this.reading = call;
    try {
      return await call;
    } finally {
      this.reading = undefined;
    }
  }

  /** Whether a call could still show a window because of a person's request. */
  private get loud() { return this.people > 0 || this.now() < this.loudUntil; }

  async quiet(query: Query): Promise<QuietAnswer> {
    let called = false;
    try {
      const value = await this.alone(() => { called = true; return this.system.get(query); });
      return value ? { value } : { waits: 'refused' };
    } catch (error) {
      // The error itself goes no further. The keychain may have been locked meanwhile.
      if (!called && this.loud) return { waits: 'busy' };
      return { waits: this.locked() ? 'locked' : called && wouldAsk(error) ? 'refused' : 'failed' };
    }
  }
}
