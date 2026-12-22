'use client';

import type { WorkspaceUser } from '@tuturuuu/types/primitives/WorkspaceUser';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { FinanceBalanceModeToggle } from '@tuturuuu/ui/finance/shared/balance-mode-toggle';
import {
  useFinanceConfidentialVisibility,
  useFinanceIncludeConfidential,
} from '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility';
import { useWorkspacePermission } from '@tuturuuu/ui/hooks/use-workspace-permission';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';

interface FinanceDisplaySettingsProps {
  workspaceId: string;
  user: WorkspaceUser | null;
}

export function FinanceDisplaySettings({
  workspaceId,
  user,
}: FinanceDisplaySettingsProps) {
  const t = useTranslations();
  const { isConfidential, setConfidential } =
    useFinanceConfidentialVisibility();

  return (
    // Bare rows: the SettingsSection around them draws the dividers.
    <>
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

      {user && (
        <IncludeConfidentialSetting workspaceId={workspaceId} user={user} />
      )}

      <SettingItemTab
        title={t('wallet-checkpoints.balance_mode')}
        description={t('settings.finance.balance_mode_description')}
      >
        <FinanceBalanceModeToggle />
      </SettingItemTab>
    </>
  );
}

/** Shown only once the viewer is known to hold `view_confidential_amount`. */
function IncludeConfidentialSetting({
  workspaceId,
  user,
}: {
  workspaceId: string;
  user: WorkspaceUser;
}) {
  const t = useTranslations();
  const { includeConfidential, setIncludeConfidential } =
    useFinanceIncludeConfidential();
  const { hasPermission: canViewConfidentialAmount } = useWorkspacePermission({
    wsId: workspaceId,
    permission: 'view_confidential_amount',
    user,
  });

  if (!canViewConfidentialAmount) return null;

  return (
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
  );
}
