'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getMobileProviderLogin,
  type MobileProviderLoginState,
  updateMobileProviderLogin,
} from '@tuturuuu/internal-api/infrastructure/mobile';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import {
  SettingsSection,
  SettingsSectionMessage,
} from '@tuturuuu/ui/custom/settings-section';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { Switch } from '@tuturuuu/ui/switch';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';

const QUERY_KEY = ['infrastructure', 'mobile-provider-login'];

/** Shows and saves only values that the server has read from the database. */
export function MobileProviderLoginSwitch() {
  const t = useTranslations('mobile-provider-login');
  const locale = useLocale();
  const labelId = useId();
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const query = useQuery({
    queryFn: () => getMobileProviderLogin(),
    queryKey: QUERY_KEY,
    refetchOnMount: 'always',
  });
  const save = useMutation({
    mutationFn: (enabled: boolean) => updateMobileProviderLogin(enabled),
    onMutate: () => queryClient.cancelQueries({ queryKey: QUERY_KEY }),
    // The save may have gone through although its answer was lost.
    onError: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }),
    onSuccess: (state: MobileProviderLoginState) =>
      queryClient.setQueryData(QUERY_KEY, state),
  });

  if (query.isPending) {
    return (
      <SettingsSection>
        <LoadingRegion srLabel={t('loading')}>
          <SkeletonList rows={1} />
        </LoadingRegion>
      </SettingsSection>
    );
  }

  // An older value may be wrong by now, so it isn't shown after a failed read.
  if (query.isError) {
    return (
      <SettingsSection>
        <SettingsSectionMessage
          tone="error"
          action={
            <Button
              disabled={query.isFetching}
              onClick={() => query.refetch()}
              size="sm"
              variant="outline"
            >
              {t('retry')}
            </Button>
          }
        >
          {t('read_error')}
        </SettingsSectionMessage>
      </SettingsSection>
    );
  }

  const { checkedAt, enabled } = query.data;
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(
    new Date(checkedAt)
  );

  return (
    <SettingsSection>
      <SettingItemTab
        description={t('description')}
        layout="compact"
        title={<span id={labelId}>{t('label')}</span>}
      >
        <Switch
          aria-labelledby={labelId}
          checked={enabled}
          disabled={save.isPending || query.isFetching}
          onCheckedChange={(next) =>
            next ? setConfirming(true) : save.mutate(false)
          }
        />
      </SettingItemTab>
      <SettingsSectionMessage className="py-3">
        <span role="status">{t(enabled ? 'on' : 'off', { time })}</span>
      </SettingsSectionMessage>
      {save.isError && (
        <SettingsSectionMessage className="py-3" tone="error">
          {t('save_error')}
        </SettingsSectionMessage>
      )}

      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('confirm_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('confirm_description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <Button
              onClick={() => {
                setConfirming(false);
                save.mutate(true);
              }}
            >
              {t('confirm')}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}
