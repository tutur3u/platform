'use client';

import { useUpdateUserConfig, useUserConfig } from './use-user-config';

export const financeReportCurrencyConfigId = (wsId: string) =>
  `FINANCE_REPORT_CURRENCY_${wsId}`;
export const financeIncludeOneOffConfigId = (wsId: string) =>
  `FINANCE_INCLUDE_ONE_OFF_${wsId}`;

/**
 * How one person reads the Overview of one workspace. Finance sessions cannot
 * use the per-workspace user config route, so the config ids carry the
 * workspace instead.
 */
export function useFinanceReportPreferences(wsId: string) {
  // The Overview waits for these, so a failed read falls back to the defaults
  // at once instead of retrying.
  const currencyId = financeReportCurrencyConfigId(wsId);
  const oneOffId = financeIncludeOneOffConfigId(wsId);
  const currency = useUserConfig(currencyId, '', { retry: false });
  const oneOff = useUserConfig(oneOffId, '', { retry: false });
  const update = useUpdateUserConfig();

  return {
    /** Null follows the workspace's default currency. */
    reportCurrency: /^[A-Z]{3}$/u.test(currency.data ?? '')
      ? (currency.data as string)
      : null,
    includeOneOff: oneOff.data === 'true',
    isLoading: currency.isLoading || oneOff.isLoading,
    isPending: update.isPending,
    setReportCurrency: (value: string | null) =>
      update.mutate({ configId: currencyId, value: value ?? '' }),
    setIncludeOneOff: (value: boolean) =>
      update.mutate({ configId: oneOffId, value: String(value) }),
  };
}
