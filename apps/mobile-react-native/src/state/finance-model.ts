import {
  EVERYTHING,
  type FinanceReads,
  type FlowTotals,
  type TransactionFilter,
} from '../data/finance-api';
import type { FinanceTransaction } from '../logic/finance/types';
import { Loaded, type LoadScope } from './loaded';
import { TransactionsController } from './transactions-controller';

const RECENT = 6;

/** The calendar month `offset` months from now, by the phone's own time. */
export function monthPeriod(offset = 0, now = new Date()) {
  const first = (month: number) =>
    new Date(now.getFullYear(), now.getMonth() + month, 1);
  return {
    start: first(offset),
    end: new Date(first(offset + 1).getTime() - 1),
  };
}

export interface MonthTotals extends FlowTotals {
  readonly start: Date;
}

/** One workspace's finances for as long as the feature is open. */
export class FinanceModel {
  readonly wallets;
  readonly categories;
  readonly budgets;
  readonly recent;
  readonly month;

  constructor(
    private readonly api: FinanceReads,
    private readonly workspaceId: string,
    private readonly scope: LoadScope
  ) {
    this.wallets = new Loaded(() => api.wallets(workspaceId), scope);
    this.categories = new Loaded(() => api.categories(workspaceId), scope);
    this.budgets = new Loaded(() => api.budgets(workspaceId), scope);
    this.recent = new Loaded(async () => {
      const page = { limit: RECENT, cursor: null };
      return (await api.transactions(workspaceId, EVERYTHING, page)).rows;
    }, scope);
    this.month = this.monthOf(null);
  }

  /** This month's totals of one wallet, or of all of them. */
  monthOf(walletId: string | null): Loaded<MonthTotals> {
    return new Loaded(async () => {
      const period = monthPeriod();
      const filter = { ...EVERYTHING, ...period, walletId };
      const totals = await this.api.totals(this.workspaceId, filter);
      return { ...totals, start: period.start };
    }, this.scope);
  }

  transactions(filter: Partial<TransactionFilter>, withTotals: boolean) {
    const { api, workspaceId, scope } = this;
    return new TransactionsController(
      api,
      workspaceId,
      scope,
      filter,
      withTotals
    );
  }

  /** `row` as a list read it at `loadedAt`, until the server answers. */
  transaction(
    row: FinanceTransaction,
    loadedAt: number | null
  ): Loaded<FinanceTransaction | null> {
    return new Loaded<FinanceTransaction | null>(
      async () => {
        const fresh = await this.api.transaction(this.workspaceId, row.id);
        if (!fresh) return null;
        // The other side of a transfer comes from the list. Its amount goes
        // with the one the list had.
        const { transfer } = row;
        return {
          ...fresh,
          transfer: transfer && {
            ...transfer,
            linkedAmount:
              fresh.amount === row.amount ? transfer.linkedAmount : null,
          },
          walletCurrency:
            fresh.walletCurrency ??
            (fresh.walletId === row.walletId ? row.walletCurrency : null),
        };
      },
      this.scope,
      { value: row, loadedAt }
    );
  }
}
