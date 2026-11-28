'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getCurrentUserAiDataConsent,
  updateCurrentUserAiDataConsent,
} from '@tuturuuu/internal-api/user-ai-data-consent';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';

// This version identifies the disclosure displayed below.
const policyVersion = '2026-11-28';

export function MiraDataConsentSettings({ userId }: { userId: string }) {
  const t = useTranslations('mira-data-consent');
  const client = useQueryClient();
  const queryKey = ['mira-ai-data-consent', userId];
  const consent = useQuery({
    queryKey,
    queryFn: getCurrentUserAiDataConsent,
  });
  const update = useMutation({
    mutationFn: (granted: boolean) =>
      updateCurrentUserAiDataConsent({ granted, policyVersion }),
    onMutate: () => client.cancelQueries({ queryKey }),
    onSuccess: (decision) => client.setQueryData(queryKey, decision),
    onError: () => {
      toast.error(t('save_error'));
      void client.invalidateQueries({ queryKey });
    },
  });

  return (
    <SettingsSection title={t('title')}>
      <SettingItemTab title={t('label')} description={t('disclosure')}>
        {consent.isError ? (
          <Button variant="outline" onClick={() => void consent.refetch()}>
            {t('retry')}
          </Button>
        ) : (
          <Switch
            aria-label={t('label')}
            checked={
              consent.data?.granted === true &&
              consent.data.policyVersion === policyVersion
            }
            disabled={!consent.data || consent.isFetching || update.isPending}
            onCheckedChange={(granted) => update.mutate(granted)}
          />
        )}
      </SettingItemTab>
    </SettingsSection>
  );
}
