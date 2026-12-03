'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Search } from '@tuturuuu/icons';
import {
  getWorkspaceConfig,
  MIRA_GOOGLE_SEARCH_CONFIG_ID,
  updateWorkspaceConfig,
} from '@tuturuuu/internal-api/workspace-configs';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { toast } from 'sonner';
import { Button } from '../button';
import { Switch } from '../switch';
import { SettingItemTab } from './settings-item-tab';

export function MiraGoogleSearchSetting({ wsId }: { wsId: string }) {
  const t = useTranslations('ws-settings');
  const common = useTranslations('common');
  const queryClient = useQueryClient();
  const id = useId();
  const configId = MIRA_GOOGLE_SEARCH_CONFIG_ID;
  const queryKey = ['workspace-config', wsId, configId];
  const setting = useQuery({
    queryKey,
    queryFn: async () => {
      const config = await getWorkspaceConfig(wsId, configId);
      return config.value === 'true';
    },
  });
  const update = useMutation({
    mutationFn: (enabled: boolean) =>
      updateWorkspaceConfig(wsId, configId, String(enabled)),
    onSuccess: (_, enabled) => queryClient.setQueryData(queryKey, enabled),
    onError: () => toast.error(t('mira_google_search_save_failed')),
  });

  return (
    <SettingItemTab
      icon={<Search className="size-4" />}
      title={<label htmlFor={id}>{t('mira_google_search')}</label>}
      description={t(
        setting.isError
          ? 'mira_google_search_load_failed'
          : 'mira_google_search_description'
      )}
    >
      {setting.isError ? (
        <Button
          onClick={() => void setting.refetch()}
          size="sm"
          variant="outline"
        >
          <RotateCcw aria-hidden className="size-4" />
          {common('retry')}
        </Button>
      ) : (
        <Switch
          checked={setting.data ?? false}
          disabled={setting.isPending || update.isPending}
          id={id}
          onCheckedChange={(enabled) => update.mutate(enabled)}
        />
      )}
    </SettingItemTab>
  );
}
