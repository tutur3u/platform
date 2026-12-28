import { useDates } from './date-text';
import { standalone } from '../../standalone';
import { PreviewUpdates } from './preview-updates';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpCircle, CircleAlert, CircleCheck, CircleHelp, RefreshCw, Terminal, TimerReset } from '@tuturuuu/icons/lucide';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { api } from '../api';
import { useI18n } from '../i18n';
import { unsentMessage } from '../lib/unsent';
import { watchWork } from '../lib/unsaved-work';
import { settingsQuery, updateQuery, type UpdateStatus, useSaveSettings } from '../settings-api';
import { desktopBridge, DesktopUpdates } from './desktop-updates';
import { DesktopNotice, DesktopSetupRow } from './desktop-setup';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';

/** The installed version, whether main has more, and running `lumen upgrade`. */
export function UpdatesSection() {
  const bridge = desktopBridge();
  if (bridge) return <DesktopUpdates bridge={bridge} />;
  if (typeof window !== 'undefined' && 'nightly' in window) {
    return <PreviewUpdates />;
  }
  return standalone ? <BinaryUpdates /> : <CheckoutUpdates />;
}

function BinaryUpdates() {
  const { t } = useI18n();
  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <Setting icon={Terminal} label={t('updates.upgrade')} hint={t('updates.standalone')}>
        <code className="rounded bg-muted px-2 py-1 font-mono text-xs">{navigator.userAgent.includes('Windows') ? 'lumen update' : '~/.local/bin/lumen update'}</code>
      </Setting>
    </SettingsSection>
  );
}

function CheckoutUpdates() {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const settings = useQuery(settingsQuery);
  const autoCheck = settings.data?.values['updates.autoCheck'] === true;
  const client = useQueryClient();
  const status = useQuery({ ...updateQuery, enabled: false });
  const manual = useMutation({
    mutationFn: () => api<UpdateStatus>('/api/update/status'),
    onSuccess: (data) => client.setQueryData(updateQuery.queryKey, data),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const checking = status.isFetching || manual.isPending;
  const save = useSaveSettings();
  const { available: count, checkedAt, error } = status.data ?? {};
  const available = count ?? 0;
  const [icon, state, hint] = checking ? [RefreshCw, t('desktopUpdate.checking')]
    : error ? [CircleAlert, t('updates.failed'), error === 'upgrade_checkout' ? t('updates.cannotCheck') : undefined]
    : !checkedAt || count === undefined || count === null ? [CircleHelp, t('updates.notChecked')]
    : [count ? ArrowUpCircle : CircleCheck, count ? t('updates.available', { n: count }) : t('updates.upToDate'), t('updates.checked', { when: dates.full(checkedAt, 'minutes') })];

  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <Setting icon={icon} label={<span role="status">{state}</span>} hint={hint}>
        <Button size="sm" variant="outline" disabled={checking} onClick={() => manual.mutate()}>
          <RefreshCw aria-hidden="true" className={checking ? 'animate-spin' : undefined} />
          {t('updates.check')}
        </Button>
        {available > 0 && <UpgradeDialog available={available} />}
      </Setting>
      <Setting icon={TimerReset} label={t('updates.autoCheck')} hint={t('updates.channelHint')}>
        <Switch
          aria-label={t('updates.autoCheck')}
          checked={autoCheck}
          onCheckedChange={(checked) => void save.mutateAsync({ 'updates.autoCheck': checked }).catch((error) => toast.error(errorMessage(error)))}
        />
      </Setting>
      <DesktopSetupRow />
    </SettingsSection>
  );
}

const NOTICE = 'lumen-update';

function UpgradeDialog({ available, open, onOpenChange }: {
  available: number; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const { t, errorMessage } = useI18n();
  const run = useMutation({
    mutationFn: () => api<{ started: boolean }>('/api/update/run', { method: 'POST' }),
    onSuccess: () => toast.loading(t('updates.running'), { id: NOTICE, position: 'bottom-right', duration: 60_000 }),
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      {open === undefined && <AlertDialogTrigger asChild>
        <Button size="sm" disabled={!available || run.isPending}><ArrowUpCircle aria-hidden="true" />{t('updates.upgrade')}</Button>
      </AlertDialogTrigger>}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('updates.confirmTitle', { n: available })}</AlertDialogTitle>
          <AlertDialogDescription>{t('updates.confirmBody')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          <AlertDialogAction disabled={!available || run.isPending} onClick={() => run.mutate()}>{t('updates.upgrade')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Manual checks also publish to this cache. No check runs until the preference is known. */
export function UpdateNotice() {
  if (desktopBridge()) return <UnsavedWork />;
  return standalone ? null : <CheckoutNotice />;
}

/** The app asks this before it quits, so text that is not saved or sent yet is not lost without a word. */
function UnsavedWork() {
  const client = useQueryClient();
  useEffect(() => watchWork(client, unsentMessage), [client]);
  return null;
}

function CheckoutNotice() {
  const { t } = useI18n();
  const client = useQueryClient();
  const enabled = useQuery({ ...settingsQuery, refetchOnWindowFocus: true }).data?.values['updates.autoCheck'] === true;
  const { data } = useQuery({
    ...updateQuery, enabled,
    refetchInterval: (query) => enabled && !query.state.data?.skipped ? 30 * 60_000 : false,
  });
  useEffect(() => {
    if (enabled && data?.skipped) void client.invalidateQueries({ queryKey: settingsQuery.queryKey });
  }, [client, enabled, data]);
  const last = useRef('');
  const [open, setOpen] = useState(false);
  const available = data?.available ?? 0;
  const version = data?.current;
  useEffect(() => {
    if (!version || !available) {
      if (last.current) toast.dismiss(NOTICE);
      last.current = '';
      return;
    }
    const key = version + '/' + available;
    if (last.current === key) return;
    last.current = key;
    toast(t('updates.notice'), {
      id: NOTICE, position: 'bottom-right', duration: 15_000,
      description: t('updates.available', { n: available }),
      action: { label: t('updates.upgrade'), onClick: () => setOpen(true) },
    });
  }, [version, available, t]);
  return (
    <>
      <DesktopNotice />
      <UpgradeDialog available={available} open={open && available > 0} onOpenChange={setOpen} />
    </>
  );
}
