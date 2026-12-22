import { useEffect } from 'react';
import { queryOptions, useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Laptop, RefreshCw, Wrench } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import type { DesktopStatus } from '../../server/desktop-routes';
import { api } from '../api';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { SettingsRow } from './settings-section';

const notice = 'desktop-notice';
const progress = 'desktop-progress';
const mutationKey = ['desktop-install'];
const desktopQuery = queryOptions({
  queryKey: ['desktop-status'],
  queryFn: () => api<DesktopStatus>('/api/desktop/status', { method: 'POST' }),
  retry: false,
});

function useDesktopSetup() {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const busy = useIsMutating({ mutationKey }) > 0;
  const { mutate } = useMutation({
    mutationKey,
    mutationFn: () => api<DesktopStatus>('/api/desktop/install', { method: 'POST' }),
    onMutate() {
      toast.dismiss(notice);
      toast.loading(t('desktop.working'), { id: progress });
    },
    onSuccess(data) {
      client.setQueryData(desktopQuery.queryKey, data);
      const message = t(`desktop.${data.state}`);
      if (data.state === 'ready') toast.success(message, { id: progress });
      else toast(message, { id: progress, duration: 10_000 });
    },
    onError(error) {
      toast.error(errorMessage(error), { id: progress, duration: 10_000 });
      void client.invalidateQueries({ queryKey: desktopQuery.queryKey });
    },
  });
  return { busy, mutate };
}

/** The root database grants a single tab the upgrade offer. Clear its cached copy too. */
export function DesktopNotice() {
  const { t } = useI18n();
  const client = useQueryClient();
  const pending = useQuery(metaQuery).data?.features.includes('desktop-setup') === true;
  const { data } = useQuery({ ...desktopQuery, enabled: pending, staleTime: Infinity });
  const { mutate } = useDesktopSetup();
  useEffect(() => {
    if (!data?.offer || !client.getQueryData(desktopQuery.queryKey)?.offer) return;
    client.setQueryData(desktopQuery.queryKey, { ...data, offer: false });
    const repair = data.state === 'repair';
    toast(t('desktop.title'), {
      id: notice, position: 'bottom-right', duration: 20_000,
      description: t(repair ? 'desktop.repair' : 'desktop.missing'),
      action: { label: t(repair ? 'desktop.fix' : 'desktop.setup'), onClick: () => mutate() },
    });
  }, [client, data, mutate, t]);
  return null;
}

export function DesktopSetupRow() {
  const { t, errorMessage } = useI18n();
  const { busy, mutate } = useDesktopSetup();
  const status = useQuery({ ...desktopQuery, refetchOnWindowFocus: true, enabled: !busy });
  const state = busy ? 'working' : status.isError ? 'error' : status.data?.state ?? 'checking';
  const hint = state === 'error' ? errorMessage(status.error) : t(`desktop.${state}`);
  const refresh = (
    <Button size="sm" variant="outline" disabled={status.isFetching} onClick={() => void status.refetch()}>
      <RefreshCw aria-hidden className={status.isFetching ? 'animate-spin' : undefined} />
      {t('local.retry')}
    </Button>
  );
  function action() {
    switch (state) {
      case 'missing':
        return <Button size="sm" onClick={() => mutate()}><Laptop aria-hidden />{t('desktop.setup')}</Button>;
      case 'links':
        return <Button size="sm" variant="outline" onClick={() => mutate()}>{t('desktop.enableLinks')}</Button>;
      case 'repair':
        return <Button size="sm" variant="outline" onClick={() => mutate()}><Wrench aria-hidden />{t('desktop.fix')}</Button>;
      case 'ready':
        return <><Badge variant="success">{t('changes.installed')}</Badge>{refresh}</>;
      case 'approval':
      case 'error':
      case 'conflict':
        return refresh;
      case 'working':
      case 'checking':
        return <RefreshCw aria-hidden className="size-4 animate-spin text-muted-foreground" />;
      case 'disabled':
      case 'unsupported':
        return null;
      default:
        return state satisfies never;
    }
  }
  return (
    <SettingsRow label={t('desktop.title')} hint={
      <span role={state === 'error' || state === 'conflict' ? 'alert' : 'status'}>{hint}</span>
    }>
      {action()}
    </SettingsRow>
  );
}
