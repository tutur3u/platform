import React, { useRef, useSyncExternalStore } from 'react';
import { RefreshControl } from 'react-native';
import type { Locale } from '../../l10n';
import type { FinanceTransaction } from '../../logic/finance/types';
import type { FinanceModel } from '../../state/finance-model';
import type { Store } from '../../state/store';
import { useReload } from '../shell/useReload';

export type FinancePage =
  | { readonly name: 'wallets' | 'transactions' | 'categories' | 'budgets' }
  | { readonly name: 'wallet'; readonly walletId: string }
  | {
      readonly name: 'transaction';
      readonly row: FinanceTransaction;
      /** When the list read it. */
      readonly loadedAt: number | null;
    };

export interface PageProps {
  readonly finance: FinanceModel;
  readonly locale: Locale;
  /** On top of the others. The pages below keep their place and rest. */
  readonly active: boolean;
  readonly showAmounts: boolean;
  readonly toggleAmounts: () => void;
  readonly open: (page: FinancePage) => void;
  readonly onBack?: () => void;
}

export const useStore = <T,>(
  store: Pick<Store<T>, 'subscribe' | 'getSnapshot'>
) => useSyncExternalStore(store.subscribe, store.getSnapshot);

/** Keeps a page fresh. `asked` is true when the person pulled to refresh. */
export function usePageReload(
  load: (asked: boolean) => Promise<unknown>,
  active: boolean
): React.ReactElement<React.ComponentProps<typeof RefreshControl>> {
  const asked = useRef(false);
  const { refreshing, refresh } = useReload(
    () => {
      const pulled = asked.current;
      asked.current = false;
      return load(pulled);
    },
    { paused: !active }
  );
  return (
    <RefreshControl
      refreshing={refreshing}
      onRefresh={() => {
        asked.current = true;
        refresh();
      }}
    />
  );
}
