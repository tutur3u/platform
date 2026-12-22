import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useEffect } from 'react';
import { useI18n } from '../i18n';
import { SettingsRow, SettingsSection } from './settings-section';

type Status = {
  version: string;
  automatic: boolean;
  phase: 'idle' | 'checking' | 'downloading' | 'current' | 'ready' | 'failed';
  next: string | null;
};
type Bridge = {
  onStatus(receive: (status: Status) => void): () => void;
  getStatus(): Promise<Status>;
  check(): Promise<Status>;
  automatic(value: boolean): Promise<Status>;
  install(): Promise<boolean>;
};

/** Present only in the public desktop app. */
export const desktopBridge = () =>
  typeof window === 'undefined' ? undefined : (window as Window & { lumenDesktop?: Bridge }).lumenDesktop;

const KEY = ['desktop-update'];

export function DesktopUpdates({ bridge }: { bridge: Bridge }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const { data } = useQuery({ queryKey: KEY, queryFn: () => bridge.getStatus() });
  useEffect(() => bridge.onStatus((status) => client.setQueryData(KEY, status)), [bridge, client]);
  const run = (action: Promise<Status | boolean>) => void action.then(
    (result) => { if (typeof result !== 'boolean') client.setQueryData(KEY, result); },
    (error) => toast.error(errorMessage(error)),
  );
  const phase = data?.phase ?? 'idle';
  const busy = phase === 'checking' || phase === 'downloading';
  return (
    <SettingsSection id="updates" title={t('settings.updates')}>
      <SettingsRow
        label={t('settings.version')}
        hint={phase === 'idle' ? undefined : <span role="status">{t(`desktopUpdate.${phase}`)}</span>}
      >
        <code>{data?.version}</code>
        {phase === 'ready'
          ? <Button size="sm" onClick={() => run(bridge.install())}>{t('desktopUpdate.install')}</Button>
          : <Button size="sm" variant="outline" disabled={!data || busy} onClick={() => run(bridge.check())}>
              <RefreshCw aria-hidden="true" className={busy ? 'animate-spin' : undefined} />{t('updates.check')}
            </Button>}
      </SettingsRow>
      <SettingsRow label={t('desktopUpdate.automatic')} hint={t('desktopUpdate.source')}>
        <Switch
          aria-label={t('desktopUpdate.automatic')} disabled={!data} checked={data?.automatic ?? true}
          onCheckedChange={(value) => run(bridge.automatic(value))}
        />
      </SettingsRow>
    </SettingsSection>
  );
}
