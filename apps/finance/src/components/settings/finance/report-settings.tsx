'use client';

import { useQuery } from '@tanstack/react-query';
import { getFinanceOverviewMetrics } from '@tuturuuu/internal-api/finance';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { useFinanceReportPreferences } from '@tuturuuu/ui/hooks/use-finance-report-preferences';
import { useWorkspaceCurrency } from '@tuturuuu/ui/hooks/use-workspace-currency';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';

interface FinanceReportSettingsProps {
  workspaceId: string;
  userId: string;
}

/** What the viewer's Overview counts, and in which currency. */
export function FinanceReportSettings({
  workspaceId,
  userId,
}: FinanceReportSettingsProps) {
  const t = useTranslations('settings.finance');
  const preferences = useFinanceReportPreferences(workspaceId);
  const {
    currency: defaultCurrency,
    error,
    isLoading,
  } = useWorkspaceCurrency(workspaceId);
  // One day of the report says whether this viewer has it and which
  // currencies the workspace's wallets use.
  const { data: walletCurrencies } = useQuery({
    queryKey: [
      'finance-overview',
      workspaceId,
      'report-currencies',
      userId,
      defaultCurrency,
    ],
    enabled: !isLoading && !error,
    queryFn: async () => {
      const today = new Date().toISOString().slice(0, 10);
      const { report } = await getFinanceOverviewMetrics(workspaceId, {
        startDate: today,
        endDate: today,
        view: 'date',
        includeConfidential: false,
        reportCurrency: defaultCurrency,
        includeOneOff: false,
      });
      return report?.currencies ?? null;
    },
    retry: false,
  });

  if (!walletCurrencies || preferences.isLoading) return null;

  const currencies = [...new Set([defaultCurrency, ...walletCurrencies])];
  const saved = preferences.reportCurrency;

  return (
    <>
      <SettingItemTab
        title={t('include_one_off')}
        description={t('include_one_off_description')}
      >
        <Switch
          aria-label={t('include_one_off')}
          checked={preferences.includeOneOff}
          disabled={preferences.isPending}
          onCheckedChange={preferences.setIncludeOneOff}
        />
      </SettingItemTab>

      {currencies.length > 1 && (
        <SettingItemTab
          title={t('report_currency')}
          description={t('report_currency_description')}
        >
          <Select
            value={
              saved && walletCurrencies.includes(saved)
                ? saved
                : defaultCurrency
            }
            disabled={preferences.isPending}
            onValueChange={(code) =>
              preferences.setReportCurrency(
                code === defaultCurrency ? null : code
              )
            }
          >
            <SelectTrigger className="w-auto" aria-label={t('report_currency')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {currencies.map((code) => (
                <SelectItem key={code} value={code}>
                  {code}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingItemTab>
      )}
    </>
  );
}
