'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { FinanceSegmentedTabs } from '../shared/segmented-tabs';

/** URL search param that switches the wallets list to archived wallets. */
export const WALLET_ARCHIVED_PARAM = 'archived';

type WalletListView = 'active' | 'archived';

export function isArchivedWalletView(value: string | null | undefined) {
  return value === 'true';
}

/** Switches the wallets list between active wallets and archived ones. */
export function WalletArchivedFilter() {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view: WalletListView = isArchivedWalletView(
    searchParams?.get(WALLET_ARCHIVED_PARAM)
  )
    ? 'archived'
    : 'active';

  const setView = (nextView: WalletListView) => {
    const params = new URLSearchParams(searchParams?.toString());
    if (nextView === 'archived') {
      params.set(WALLET_ARCHIVED_PARAM, 'true');
    } else {
      params.delete(WALLET_ARCHIVED_PARAM);
    }
    const query = params.toString();
    router.replace(query ? `${pathname}?${query}` : pathname);
  };

  return (
    <FinanceSegmentedTabs
      value={view}
      onValueChange={setView}
      label={t('ws-wallets.archive_filter')}
      options={[
        { value: 'active', label: t('ws-wallets.active') },
        { value: 'archived', label: t('ws-wallets.archived') },
      ]}
    />
  );
}
