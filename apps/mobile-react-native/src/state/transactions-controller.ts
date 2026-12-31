import type { ApiFailure } from '../data/account-api';
import {
  EVERYTHING,
  type FinanceReads,
  type FlowTotals,
  type TransactionFilter,
} from '../data/finance-api';
import type { FinanceTransaction } from '../logic/finance/types';
import { apiFailureOf, type LoadScope } from './loaded';
import { Store } from './store';
import type { LoadState } from './tasks-controller';

const PER_PAGE = 50;
/** A longer list is read again only when the person asks for it. */
const MOST_AT_ONCE = 200;
/** Pages without a match that one request goes through. */
const EMPTY_PAGES = 5;

export interface TransactionsState {
  readonly filter: TransactionFilter;
  readonly rows: readonly FinanceTransaction[];
  readonly load: LoadState;
  readonly failure: ApiFailure | null;
  /** Whether the rows, even if there are none, are an answer to `filter`. */
  readonly answered: boolean;
  /** When the oldest of the rows were read. */
  readonly loadedAt: number | null;
  /** The list is too long to be read again by itself. */
  readonly paused: boolean;
  readonly hasMore: boolean;
  readonly more: 'idle' | 'loading' | 'failed';
  readonly moreFailure: ApiFailure | null;
  /** Of everything that matches, never only of the rows read so far. */
  readonly totals: FlowTotals | null;
  readonly totalsFailed: boolean;
}

const nothing = {
  rows: [],
  answered: false,
  loadedAt: null,
  paused: false,
  hasMore: false,
  more: 'idle',
  moreFailure: null,
  totals: null,
  totalsFailed: false,
} as const;

/** Transactions by one filter, newest first, with older ones on request. */
export class TransactionsController extends Store<TransactionsState> {
  private run = 0;
  private next: string | null = null;
  /** Rows the server gave, including those the filter left out here. */
  private readRows = 0;

  constructor(
    private readonly api: FinanceReads,
    private readonly workspaceId: string,
    private readonly scope: LoadScope,
    filter: Partial<TransactionFilter> = {},
    private readonly withTotals = true
  ) {
    super({
      filter: { ...EVERYTHING, ...filter },
      load: 'loading',
      failure: null,
      ...nothing,
    });
  }

  /** Shows nothing of the earlier filter while the new one loads. */
  readonly setFilter = (change: Partial<TransactionFilter>): Promise<void> => {
    this.next = null;
    this.readRows = 0;
    this.patch({
      filter: { ...this.getSnapshot().filter, ...change },
      failure: null,
      ...nothing,
    });
    return this.refresh();
  };

  /** Reads what is shown again; a very long list only when `asked`. */
  readonly refresh = async (asked = true): Promise<void> => {
    if (this.scope.signal.aborted) return;
    const busy = this.getSnapshot().more === 'loading';
    if (!asked && busy) return;
    if (!asked && this.readRows > MOST_AT_ONCE) {
      this.patch({ paused: true });
      return;
    }
    const run = ++this.run;
    const limit =
      this.readRows > MOST_AT_ONCE
        ? PER_PAGE
        : Math.max(PER_PAGE, this.readRows);
    this.patch({ load: 'loading', more: 'idle', moreFailure: null });
    await Promise.all([this.readFirst(run, limit), this.readTotals(run)]);
  };

  readonly loadMore = async (): Promise<void> => {
    const { load, more, rows } = this.getSnapshot();
    if (!this.next || more === 'loading' || load === 'loading') return;
    const { run } = this;
    this.patch({ more: 'loading', moreFailure: null });
    try {
      const page = await this.readPages(this.next, PER_PAGE, run);
      if (!this.isCurrent(run)) return;
      // A transaction can move between two pages.
      const seen = new Set(rows.map(({ id }) => id));
      this.next = page.next;
      this.readRows += page.read;
      this.patch({
        rows: [...rows, ...page.rows.filter(({ id }) => !seen.has(id))],
        hasMore: page.next !== null,
        more: 'idle',
      });
    } catch (error) {
      if (!this.isCurrent(run)) return;
      const failure = apiFailureOf(error);
      if (failure === 'forbidden') this.fail(failure);
      else this.patch({ more: 'failed', moreFailure: failure });
      if (failure === 'signInAgain') this.scope.sessionEnded();
    }
  };

  private async readFirst(run: number, limit: number): Promise<void> {
    try {
      const page = await this.readPages(null, limit, run);
      if (!this.isCurrent(run)) return;
      this.next = page.next;
      this.readRows = page.read;
      this.patch({
        rows: page.rows,
        load: 'ready',
        failure: null,
        answered: true,
        loadedAt: Date.now(),
        paused: false,
        hasMore: page.next !== null,
      });
    } catch (error) {
      if (!this.isCurrent(run)) return;
      const failure = apiFailureOf(error);
      this.fail(failure);
      if (failure === 'signInAgain') this.scope.sessionEnded();
    }
  }

  private async readTotals(run: number): Promise<void> {
    const { filter } = this.getSnapshot();
    if (!this.withTotals || filter.kind === 'transfer') return;
    try {
      const totals = await this.api.totals(this.workspaceId, filter);
      if (this.isCurrent(run)) this.patch({ totals, totalsFailed: false });
    } catch {
      // Earlier totals can contradict the rows that were just read.
      if (this.isCurrent(run)) this.patch({ totals: null, totalsFailed: true });
    }
  }

  /**
   * Transfers are neither income nor expenses. They are sorted out here, so a
   * page can turn out empty.
   */
  private async readPages(from: string | null, limit: number, run: number) {
    const { filter } = this.getSnapshot();
    let cursor = from;
    let read = 0;
    for (let page = 1; ; page++) {
      const answer = await this.api.transactions(this.workspaceId, filter, {
        limit,
        cursor,
      });
      read += answer.rows.length;
      const rows =
        filter.kind === 'all'
          ? answer.rows
          : answer.rows.filter(
              ({ transfer }) =>
                (transfer !== null) === (filter.kind === 'transfer')
            );
      if (
        rows.length > 0 ||
        !answer.next ||
        page === EMPTY_PAGES ||
        !this.isCurrent(run)
      ) {
        return { rows, read, next: answer.next };
      }
      cursor = answer.next;
    }
  }

  private fail(failure: ApiFailure): void {
    if (failure === 'forbidden') {
      this.next = null;
      this.readRows = 0;
    }
    this.patch({
      ...(failure === 'forbidden' && nothing),
      load: 'failed',
      failure,
    });
  }

  private isCurrent = (run: number) =>
    !this.scope.signal.aborted && run === this.run;

  private patch(change: Partial<TransactionsState>): void {
    this.set({ ...this.getSnapshot(), ...change });
  }
}
