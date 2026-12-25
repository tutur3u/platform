import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpCircle, CircleAlert, CircleCheck, Download, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect } from 'react';
import { useI18n } from '../i18n';
import { useDates } from './date-text';
import { Setting } from './setting-parts';

type Step = 'offered' | 'downloading' | 'checking' | 'waiting' | 'opening' | 'failed' | 'later' | 'older' | 'space';
export type UpgradeStatus = { phase: Step; done: number; size: number | null; shown: boolean; missing: number; notCopied: boolean; mayHave: boolean }
  | { phase: 'copied'; at: number } | null;
export type UpgradeBridge = {
  onStatus(receive: (status: UpgradeStatus) => void): () => void;
  getStatus(): Promise<UpgradeStatus>;
  start(): Promise<UpgradeStatus>;
  shown(): Promise<UpgradeStatus>;
  open(): Promise<boolean>;
};

const KEY = ['desktop-upgrade'];
const ICONS = {
  offered: ArrowUpCircle, downloading: Download, checking: RefreshCw, waiting: RefreshCw, opening: RefreshCw,
  failed: CircleAlert, later: CircleAlert, older: CircleAlert, space: CircleAlert, copied: CircleCheck,
};
const BUSY: readonly string[] = ['downloading', 'checking', 'waiting', 'opening'];

/** Present only in the public Mac app, and only while a signed offer fits this Mac or the data was copied. */
export function useUpgrade(bridge: UpgradeBridge | undefined) {
  const client = useQueryClient();
  useEffect(() => bridge?.onStatus((status) => client.setQueryData(KEY, status)), [bridge, client]);
  const { data } = useQuery({ queryKey: KEY, queryFn: () => bridge!.getStatus(), enabled: Boolean(bridge) });
  const run = (action: 'start' | 'shown') => bridge![action]().then((status) => client.setQueryData(KEY, status));
  return { status: data ?? null, start: () => run('start'), shown: () => run('shown') };
}

export function UpgradeRow({ bridge }: { bridge: UpgradeBridge }) {
  const { t, errorMessage } = useI18n();
  const dates = useDates();
  const { status, start } = useUpgrade(bridge);
  if (!status) return null;
  const say = (error: unknown) => void toast.error(errorMessage(error));
  if (status.phase === 'copied') {
    const open = () => void bridge.open().then((opened) => { if (!opened) toast.error(t('toTuturuuu.notFound')); }, say);
    return (
      <Setting icon={ICONS.copied} label={<span role="status">{t('toTuturuuu.copied', { when: dates.full(status.at) })}</span>} hint={t('toTuturuuu.stays')}>
        <Button size="sm" variant="outline" onClick={open}>{t('toTuturuuu.openNow')}</Button>
      </Setting>
    );
  }
  const { phase, done, size, missing, notCopied, mayHave } = status;
  // What Tuturuuu said about the last try, until the next one begins.
  const last = phase === 'offered' && notCopied;
  const label = last ? t('toTuturuuu.notCopied') : phase === 'downloading' ? t('toTuturuuu.downloading', { n: done })
    : phase === 'space' ? t('toTuturuuu.space', { gb: Math.ceil(missing / 1e9) }) : t(`toTuturuuu.${phase}`);
  // Before the press: what it does, when nothing is copied, and who can read the copy.
  const hint = size ? [last && t('toTuturuuu.whyNot'), t('toTuturuuu.hint', { mb: Math.ceil(size / 1_000_000) }), !last && mayHave && t('toTuturuuu.mayHave'), !last && t('toTuturuuu.onlyUnused'), t('toTuturuuu.readable')].filter(Boolean).join(' ') : undefined;
  return (
    <Setting icon={last ? CircleAlert : ICONS[phase]} label={<span role="status">{label}</span>} hint={hint}>
      <Button size="sm" disabled={BUSY.includes(phase)} onClick={() => void start().catch(say)}>{t('toTuturuuu.button')}</Button>
    </Setting>
  );
}
