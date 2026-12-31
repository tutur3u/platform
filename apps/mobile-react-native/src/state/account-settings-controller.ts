import type {
  AccountSettingsService,
  DateSettings,
  Profile,
  ProfileNames,
} from '../data/account-settings-api';
import {
  RequestError,
  type RequestFailure,
  requestFailureOf,
} from '../data/workspace-requests';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface Loaded<T> {
  readonly load: LoadState;
  readonly failure: RequestFailure | null;
  /** What the server last said; null until it was read once. */
  readonly value: T | null;
}

export interface AccountSettingsState {
  readonly dates: Loaded<DateSettings>;
  readonly profile: Loaded<Profile>;
  readonly saving: boolean;
}

/** Why a change was not saved. */
export interface SaveProblem {
  readonly failure: RequestFailure;
  /** Seconds until the server takes it, when it said so. */
  readonly retryAfter: number | null;
  /** The name that was not saved, when another one was. */
  readonly name?: keyof ProfileNames;
}

export interface AccountSettingsOptions {
  readonly api: AccountSettingsService;
  /** Aborted when the account leaves the screen. */
  readonly signal: AbortSignal;
  readonly onSessionEnded: () => void;
  /** The server holds other date settings than before. */
  readonly onDatesChanged: () => void;
}

type Part = 'dates' | 'profile';

const nameOrder = ['displayName', 'fullName'] as const;

const unread = { load: 'loading', failure: null, value: null } as const;

/**
 * The settings of one account. Only what the server confirmed is shown as set,
 * and nothing is sent again unless the person asks.
 */
export class AccountSettingsController extends Store<AccountSettingsState> {
  /** Reads that began before a change say nothing about it. */
  private readonly runs = { dates: 0, profile: 0 };

  constructor(private readonly options: AccountSettingsOptions) {
    super({ dates: unread, profile: unread, saving: false });
  }

  readonly loadDates = (): Promise<void> =>
    this.load('dates', () => this.options.api.dates(this.options.signal));

  readonly loadProfile = (): Promise<void> =>
    this.load('profile', () => this.options.api.profile(this.options.signal));

  /** Null once the server holds the change. */
  readonly saveDates = (
    change: Partial<DateSettings>
  ): Promise<SaveProblem | null> =>
    this.save(async () => {
      const { api, signal, onDatesChanged } = this.options;
      let value: DateSettings;
      try {
        value = await api.saveDates(change, signal);
      } catch (error) {
        value = await this.afterLostAnswer(error, change, () =>
          api.dates(signal)
        );
      }
      this.confirm('dates', value);
      onDatesChanged();
    });

  /**
   * Saves the given names that differ from what the server holds, one after the
   * other. A name that was saved stays saved when the next one is refused.
   */
  readonly saveNames = async (
    names: Partial<ProfileNames>
  ): Promise<SaveProblem | null> => {
    const saved = new Set<keyof ProfileNames>();
    const problem = await this.save(async () => {
      const { api, signal } = this.options;
      for (const name of nameOrder) {
        const wanted = names[name];
        const { value } = this.getSnapshot().profile;
        if (!value || wanted === undefined || value[name] === wanted) continue;
        const change: Partial<Profile> = { [name]: wanted };
        let now: Profile;
        try {
          await api.saveName(name, wanted, signal);
          now = { ...value, ...change };
        } catch (error) {
          now = await this.afterLostAnswer(error, change, () =>
            api.profile(signal)
          );
        }
        this.confirm('profile', now);
        saved.add(name);
      }
    });
    if (!problem || saved.size === 0) return problem;
    const name = nameOrder.find(
      (item) => names[item] !== undefined && !saved.has(item)
    );
    return { ...problem, name };
  };

  /** What the server holds, if a change without an answer did arrive. */
  private async afterLostAnswer<T extends object>(
    error: unknown,
    change: Partial<T>,
    read: () => Promise<T>
  ): Promise<T> {
    const lost =
      error instanceof RequestError && error.failure === 'unconfirmed';
    if (!lost) throw error;
    const now = await read().catch(() => null);
    const arrived =
      now !== null &&
      (Object.keys(change) as (keyof T)[]).every(
        (key) => now[key] === change[key]
      );
    if (!arrived) throw error;
    return now;
  }

  /** One change at a time. */
  private async save(action: () => Promise<void>): Promise<SaveProblem | null> {
    const { signal } = this.options;
    if (this.getSnapshot().saving || signal.aborted) {
      return { failure: 'stopped', retryAfter: null };
    }
    this.set({ ...this.getSnapshot(), saving: true });
    try {
      await action();
      return null;
    } catch (error) {
      return {
        failure: this.failureOf(error),
        retryAfter: error instanceof RequestError ? error.retryAfter : null,
      };
    } finally {
      this.set({ ...this.getSnapshot(), saving: false });
    }
  }

  private async load(part: Part, read: () => Promise<object>): Promise<void> {
    const run = ++this.runs[part];
    const update = (next: Partial<Loaded<object>>) => {
      if (run === this.runs[part]) this.update(part, next);
    };
    update({ load: 'loading' });
    try {
      const value = await read();
      update({ load: 'ready', failure: null, value });
    } catch (error) {
      update({ load: 'failed', failure: this.failureOf(error) });
    }
  }

  /** What the server holds after a change. */
  private confirm(part: Part, value: DateSettings | Profile): void {
    this.runs[part] += 1;
    this.update(part, { load: 'ready', failure: null, value });
  }

  private update(part: Part, next: Partial<Loaded<object>>): void {
    const state = this.getSnapshot();
    this.set({ ...state, [part]: { ...state[part], ...next } });
  }

  private failureOf(error: unknown): RequestFailure {
    const failure = requestFailureOf(error, this.options.signal);
    if (failure === 'signInAgain') this.options.onSessionEnded();
    return failure;
  }

  /** Nothing is shown any more once the account left. */
  protected override set(state: AccountSettingsState): void {
    if (!this.options.signal.aborted) super.set(state);
  }
}
