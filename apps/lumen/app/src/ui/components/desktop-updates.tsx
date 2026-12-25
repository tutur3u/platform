import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpCircle, CircleAlert, CircleCheck, CircleHelp, Download, RefreshCw, TimerReset } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect } from 'react';
import { useI18n } from '../i18n';
import { restart } from '../lib/restart';
import { Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import { type UpgradeBridge, UpgradeRow } from './upgrade-row';

type Status = {
  version: string;
  automatic: boolean;
  phase: 'idle' | 'checking' | 'downloading' | 'current' | 'ready' | 'failed';
  next: string | null;
  /** A signed notice for this system: what holds for the person's data, and whether this version has shown it. */
  moved?: { data: 'stays' | 'move'; shown: boolean } | null;
};
type Bridge = {
  onStatus(receive: (status: Status) => void): () => void;
  getStatus(): Promise<Status>;
  check(): Promise<Status>;
  automatic(value: boolean): Promise<Status>;
  install(back?: 'back'): Promise<boolean>;
  seen(): Promise<Status>;
  moved(): Promise<Status>;
  /** The way to Tuturuuu, with a status of its own. */
  upgrade?: UpgradeBridge;
};

/** Present only in the public desktop app. */
export const desktopBridge = () =>
  typeof window === 'undefined' ? undefined : (window as Window & { lumenDesktop?: Bridge }).lumenDesktop;

const KEY = ['desktop-update'];
const ICONS = { idle: CircleHelp, checking: RefreshCw, downloading: Download, current: CircleCheck, ready: ArrowUpCircle, failed: CircleAlert };

export function useDesktopStatus(bridge: Bridge | undefined) {
  const client = useQueryClient();
  useEffect(() => bridge?.onStatus((status) => client.setQueryData(KEY, status)), [bridge, client]);
  return useQuery({ queryKey: KEY, queryFn: () => bridge!.getStatus(), enabled: Boolean(bridge) });
}

export function DesktopUpdates({ bridge }: { bridge: Bridge }) {
  const { t, errorMessage, language } = useI18n();
  const client = useQueryClient();
  const { data } = useDesktopStatus(bridge);
  const run = (action: Promise<Status | boolean>) => void action.then(
    (result) => { if (typeof result !== 'boolean') client.setQueryData(KEY, result); },
    (error) => toast.error(errorMessage(error)),
  );
  const phase = data?.phase ?? 'idle';
  const busy = phase === 'checking' || phase === 'downloading';
  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <Setting icon={ICONS[phase]} label={<span role="status">{t(phase === 'idle' ? 'updates.notChecked' : `desktopUpdate.${phase}`)}</span>}>
        {phase === 'ready'
          ? <Button size="sm" onClick={() => run(restart(bridge, language === 'vi'))}>{t('desktopUpdate.install')}</Button>
          : <Button size="sm" variant="outline" disabled={!data || busy} onClick={() => run(bridge.check())}>
              <RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : undefined} />{t('updates.check')}
            </Button>}
      </Setting>
      <Setting icon={TimerReset} label={t('desktopUpdate.automatic')} hint={t('desktopUpdate.source')}>
        <Switch
          aria-label={t('desktopUpdate.automatic')} disabled={!data} checked={data?.automatic ?? true}
          onCheckedChange={(value) => run(bridge.automatic(value))}
        />
      </Setting>
      {bridge.upgrade && <UpgradeRow bridge={bridge.upgrade} />}
    </SettingsSection>
  );
}
