import { ApiError, type ApiFailure } from '../data/account-api';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

export interface LoadedState<T> {
  /** What was read last; undefined before the first answer. */
  readonly value: T | undefined;
  /** When `value` was read, or null without one. */
  readonly loadedAt: number | null;
  readonly load: LoadState;
  readonly failure: ApiFailure | null;
}

/** The account and workspace a value belongs to. */
export interface LoadScope {
  readonly signal: AbortSignal;
  readonly sessionEnded: () => void;
}

export const apiFailureOf = (error: unknown): ApiFailure =>
  error instanceof ApiError ? error.failure : 'unavailable';

/**
 * One thing read from the server, kept in memory only. A failed reload keeps
 * what was there, except what the person may no longer read. An answer that
 * comes after a newer request or for an earlier workspace is dropped.
 */
export class Loaded<T> extends Store<LoadedState<T>> {
  private run = 0;

  constructor(
    private readonly read: () => Promise<T>,
    private readonly scope: LoadScope,
    earlier?: { readonly value: T; readonly loadedAt: number | null }
  ) {
    super({
      value: earlier?.value,
      loadedAt: earlier?.loadedAt ?? null,
      load: 'loading',
      failure: null,
    });
  }

  readonly refresh = async (): Promise<void> => {
    const { signal, sessionEnded } = this.scope;
    if (signal.aborted) return;
    const run = ++this.run;
    const current = () => !signal.aborted && run === this.run;
    this.set({ ...this.getSnapshot(), load: 'loading' });
    try {
      const value = await this.read();
      if (!current()) return;
      this.set({ value, loadedAt: Date.now(), load: 'ready', failure: null });
    } catch (error) {
      if (!current()) return;
      const failure = apiFailureOf(error);
      this.set({
        ...(failure === 'forbidden'
          ? { value: undefined, loadedAt: null }
          : this.getSnapshot()),
        load: 'failed',
        failure,
      });
      if (failure === 'signInAgain') sessionEnded();
    }
  };
}
