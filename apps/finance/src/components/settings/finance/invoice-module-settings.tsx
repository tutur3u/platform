'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from '@tuturuuu/icons';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { updateWorkspaceConfig } from '@tuturuuu/internal-api/workspace-configs';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { useWorkspaceConfig } from '@tuturuuu/ui/hooks/use-workspace-config';
import { Label } from '@tuturuuu/ui/label';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  FINANCE_INVOICES_CONFIG_ID,
  isFinanceInvoicesConfigEnabled,
} from '@/lib/invoices-module';

interface Props {
  workspaceId: string;
}

export default function InvoiceModuleSettings({ workspaceId }: Props) {
  const t = useTranslations('settings.finance');
  const tModule = useTranslations('finance-invoices-module');
  const router = useRouter();
  const queryClient = useQueryClient();
  const queryKey = [
    'workspace-config',
    workspaceId,
    FINANCE_INVOICES_CONFIG_ID,
  ];
  // Reading this config needs manage_workspace_settings, so a refused read
  // means the viewer cannot change it either.
  const config = useWorkspaceConfig<string>(
    workspaceId,
    FINANCE_INVOICES_CONFIG_ID,
    'false'
  );

  const update = useMutation({
    mutationFn: (enabled: boolean) =>
      updateWorkspaceConfig(
        workspaceId,
        FINANCE_INVOICES_CONFIG_ID,
        String(enabled)
      ),
    onSuccess: (_, enabled) => {
      queryClient.setQueryData(queryKey, String(enabled));
      toast.success(tModule('update_success'));
      // The sidebar and invoice pages are server-rendered from this flag.
      router.refresh();
    },
    onError: () => {
      toast.error(tModule('update_error'));
      queryClient.invalidateQueries({ queryKey });
    },
  });

  if (config.isPending) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="size-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const denied =
    config.error instanceof InternalApiError && config.error.status === 403;

  // The switch would show a setting that could not be read as off.
  if (config.isError && !denied) {
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          action={
            <Button
              disabled={config.isFetching}
              onClick={() => config.refetch()}
              size="sm"
              variant="outline"
            >
              {tModule('retry')}
            </Button>
          }
        >
          {tModule('unavailable_title')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  }

  const canManage = !denied;
  const enabled = update.isPending
    ? Boolean(update.variables)
    : isFinanceInvoicesConfigEnabled(config.data);

  return (
    <SettingsSection>
      <SettingItemTab
        title={
          <Label htmlFor="finance-invoices-module-toggle">
            {t('invoices_module_toggle')}
          </Label>
        }
        description={
          canManage
            ? t('invoices_module_toggle_description')
            : t('invoices_module_admin_only')
        }
      >
        <Switch
          id="finance-invoices-module-toggle"
          checked={enabled}
          disabled={!canManage || update.isPending}
          onCheckedChange={(checked) => update.mutate(checked)}
        />
      </SettingItemTab>
    </SettingsSection>
  );
}
