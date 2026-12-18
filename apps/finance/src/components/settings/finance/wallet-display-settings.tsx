'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { FINANCE_SHOW_WALLET_CREDIT_LIMIT_CONFIG_ID } from '@tuturuuu/ui/finance/wallets/wallet-credit-limit-line';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import { useUserBooleanConfig } from '@/hooks/use-user-config';

/** Personal display choices for the wallets list. */
export default function WalletDisplaySettings() {
  const t = useTranslations('settings.finance');
  const { isLoading, isPending, setValue, value } = useUserBooleanConfig(
    FINANCE_SHOW_WALLET_CREDIT_LIMIT_CONFIG_ID,
    false
  );

  return (
    <SettingsSection>
      <SettingItemTab
        title={t('show_wallet_credit_limit')}
        description={t('show_wallet_credit_limit_description')}
      >
        <Switch
          aria-label={t('show_wallet_credit_limit')}
          checked={value}
          disabled={isLoading || isPending}
          onCheckedChange={setValue}
        />
      </SettingItemTab>
    </SettingsSection>
  );
}
