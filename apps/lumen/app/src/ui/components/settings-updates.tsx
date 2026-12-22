import { standalone } from '../../standalone';
import { UpdatesView } from '../routes/updates';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ArrowUpCircle, RefreshCw } from '@tuturuuu/icons/lucide';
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
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { api } from '../api';
import { useI18n } from '../i18n';
import { metaQuery } from '../queries';
import { settingsQuery, updateQuery, type UpdateStatus, useSaveSettings } from '../settings-api';
import { desktopBridge, DesktopUpdates } from './desktop-updates';
import { DesktopNotice, DesktopSetupRow } from './desktop-setup';
import { SettingsRow, SettingsSection } from './settings-section';

/** The installed version, whether main has more, and running `lumen upgrade`. */
export function UpdatesSection() {
  const bridge = desktopBridge();
  if (bridge) return <DesktopUpdates bridge={bridge} />;
  if (typeof window !== 'undefined' && 'nightly' in window) {
    return <UpdatesView embedded />;
  }
  return standalone ? <BinaryUpdates /> : <CheckoutUpdates />;
}

function BinaryUpdates() {
  const { t } = useI18n();
  const meta = useQuery(metaQuery);
  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <SettingsRow label={t('settings.version')} hint={t('updates.standalone')}>
        <code>{meta.data?.version}</code>
      </SettingsRow>
      <div className="px-4 pb-4"><code>{navigator.userAgent.includes('Windows') ? 'lumen update' : '~/.local/bin/lumen update'}</code></div>
    </SettingsSection>
  );
}

function CheckoutUpdates() {
  const { t, errorMessage } = useI18n();
  const meta = useQuery(metaQuery);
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
  const available = status.data?.available ?? 0;

  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <SettingsRow
        label={t('settings.version')}
        hint={
          status.data?.error
            ? t('updates.cannotCheck')
            : status.data?.checkedAt
              ? t('updates.checked', { when: new Date(status.data.checkedAt).toLocaleTimeString() })
              : undefined
        }
      >
        <code className="rounded bg-muted px-2 py-1 font-mono text-xs">
          {meta.data?.version}
          {status.data?.current ? ` · ${status.data.current.slice(0, 7)}` : ''}
        </code>
        {available > 0 ? <Badge variant="success">{t('updates.available', { n: available })}</Badge> : status.data?.available === 0 && !status.data.error ? <Badge variant="outline">{t('updates.upToDate')}</Badge> : null}
      </SettingsRow>
      <DesktopSetupRow />
      <SettingsRow label={t('updates.channel')} hint={t('updates.channelHint')}>
        <code className="rounded bg-muted px-2 py-1 font-mono text-xs">main</code>
      </SettingsRow>
      <SettingsRow label={t('updates.autoCheck')}>
        <Switch
          aria-label={t('updates.autoCheck')}
          checked={autoCheck}
          onCheckedChange={(checked) => void save.mutateAsync({ 'updates.autoCheck': checked }).catch((error) => toast.error(errorMessage(error)))}
        />
      </SettingsRow>
      <div className="flex flex-wrap justify-end gap-2 p-4">
        <Button variant="outline" asChild>
          <Link to="/changelog">{t('changes.title')}</Link>
        </Button>
        <Button variant="outline" disabled={checking} onClick={() => manual.mutate()}>
          <RefreshCw className={checking ? 'animate-spin' : undefined} />
          {t('updates.check')}
        </Button>
        <UpgradeDialog available={available} />
      </div>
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
        <Button disabled={!available || run.isPending}><ArrowUpCircle />{t('updates.upgrade')}</Button>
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
  return standalone ? null : <CheckoutNotice />;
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

const SHORTCUTS: [string, string][] = [
  ['⌘ K / Ctrl K', 'shortcuts.palette'],
  ['/', 'shortcuts.search'],
  ['N', 'shortcuts.add'],
  ['G', 'shortcuts.generate'],
  ['J / K', 'shortcuts.move'],
  ['Enter / F2', 'shortcuts.edit'],
  ['Esc', 'shortcuts.close'],
  ['[[', 'shortcuts.link'],
];

export function ShortcutsSection() {
  const { t } = useI18n();
  return (
    <SettingsSection id="shortcuts" title={t('settings.shortcuts')}>
      {SHORTCUTS.map(([keys, label]) => (
        <SettingsRow key={label} label={t(label as Parameters<typeof t>[0])}>
          <kbd className="rounded border bg-muted px-2 py-0.5 font-mono text-xs">{keys}</kbd>
        </SettingsRow>
      ))}
    </SettingsSection>
  );
}
