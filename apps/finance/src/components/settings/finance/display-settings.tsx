'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { FinanceBalanceModeToggle } from '@tuturuuu/ui/finance/shared/balance-mode-toggle';
import {
  useFinanceConfidentialVisibility,
  useFinanceIncludeConfidential,
} from '@tuturuuu/ui/finance/shared/use-finance-confidential-visibility';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';

export function FinanceDisplaySettings() {
  const t = useTranslations();
  const { isConfidential, setConfidential } =
    useFinanceConfidentialVisibility();
  const { includeConfidential, setIncludeConfidential } =
    useFinanceIncludeConfidential();

  return (
    <div className="space-y-6">
      <SettingItemTab
        title={t('transaction-data-table.hide_confidential')}
        description={t('settings.finance.hide_numbers_default_description')}
      >
        <Switch
          aria-label={t('transaction-data-table.hide_confidential')}
          checked={isConfidential}
          onCheckedChange={setConfidential}
        />
      </SettingItemTab>

      <SettingItemTab
        title={t('finance-overview.include-confidential')}
        description={t('finance-overview.confidential-mode-tooltip')}
      >
        <Switch
          aria-label={t('finance-overview.include-confidential')}
          checked={includeConfidential}
          onCheckedChange={setIncludeConfidential}
        />
      </SettingItemTab>

      <SettingItemTab
        title={t('wallet-checkpoints.balance_mode')}
        description={t('settings.finance.balance_mode_description')}
      >
        <FinanceBalanceModeToggle />
      </SettingItemTab>
    </div>
  );
}
