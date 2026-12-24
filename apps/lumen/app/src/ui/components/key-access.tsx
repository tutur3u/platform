import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, KeyRound, RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { ApiError, api } from '../api';
import { useI18n } from '../i18n';
import { allowKey, type KeyStatus, keysQuery, type ProviderKeys, stopKey } from '../keys-api';
import { requests } from '../request-activity';
import { Setting } from './setting-parts';
import '../keys.css';

const NOTICE = 'key-access-notice';
/** At the top, so it never covers the place where a question is typed. */
const PLACE = { position: 'top-center', className: 'key-access-toast' } as const;
const idOf = (provider: ProviderKeys) => `key-access-${provider.name}`;
const settled = ({ access }: ProviderKeys) => !access || access === 'read';
const reading = ({ access }: ProviderKeys) => access === 'reading' || access === 'asking';
/** Every second while a key is being read, so a prompt that stays open is noticed, and while a request could still start that. */
export const keysAgain = (status: KeyStatus | undefined, busy: boolean) =>
  status?.providers.some(reading) || (busy && !status?.providers.every(settled)) ? 1_000 : false;

/** Asks the system for a provider's saved key and refreshes what depended on it. `again`: after a refusal, see `allowKey`. */
export function useAllowKey(again = false) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (provider: string) => allowKey(provider, again),
    onSuccess: () => toast.success(t('keyAccess.allowed')),
    // A refusal has its own message with the way out, shown from the key's state.
    onError: (error) => { if (!(error instanceof ApiError && error.code === 'key_denied')) toast.error(errorMessage(error)); },
    onSettled: () => Promise.all([['keys'], ['mind']].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
}

/** A press on a message is not a press outside an open dialog, which would close it with what was typed. */
function keepDialogOpen(event: PointerEvent) {
  if (event.target instanceof Element && event.target.closest('.key-access-toast')) event.stopPropagation();
}

/** Whether the person refused the key in use for `provider` in this run. */
export function useKeyRefused(provider: string) {
  return useQuery(keysQuery).data?.providers.some(({ name, access }) => name === provider && access === 'denied') ?? false;
}

/** Says in plain words that the system is asking for a saved key, and what to do after a refusal. */
export function KeyAccessNotice() {
  const { t } = useI18n();
  const client = useQueryClient();
  const busy = useSyncExternalStore(requests.subscribe, requests.busy);
  const { data } = useQuery({
    ...keysQuery,
    // Only while a request could be waiting for the prompt. Otherwise nothing is asked.
    refetchInterval: ({ state }) => keysAgain(state.data, busy),
    refetchIntervalInBackground: true,
  });
  const allow = useAllowKey(true);
  const { mutate } = allow;
  const before = useRef(new Map<string, ProviderKeys['access']>());

  useEffect(() => { if (busy) void client.invalidateQueries({ queryKey: ['keys'] }); }, [busy, client]);

  useEffect(() => {
    if (!data) return;
    for (const provider of data.providers) {
      const { access, label, name } = provider;
      const last = before.current.get(name);
      before.current.set(name, access);
      if (access === last) continue;
      const id = idOf(provider);
      const values = { provider: label };
      if (access === 'asking') {
        toast(t('keyAccess.asking', values), {
          id, ...PLACE, duration: Infinity, icon: <KeyRound className="size-4" aria-hidden="true" />, action: undefined,
          description: t(data.mac ? 'keyAccess.askingMac' : 'keyAccess.askingOther'),
        });
      } else if (access === 'denied' && last !== undefined) {
        toast.warning(t('keyAccess.denied', values), {
          // Settings and the failed request keep saying it after this is gone.
          id, ...PLACE, duration: 12_000, icon: undefined, description: t(data.mac ? 'keyAccess.deniedMac' : 'keyAccess.deniedOther', values),
          action: { label: t('keyAccess.retry'), onClick: (event) => { event.preventDefault(); mutate(name); } },
        });
      } else toast.dismiss(id);
    }
  }, [data, mutate, t]);

  useEffect(() => {
    document.addEventListener('pointerdown', keepDialogOpen, true);
    return () => document.removeEventListener('pointerdown', keepDialogOpen, true);
  }, []);

  const notice = data?.notice === true;
  useEffect(() => {
    if (!notice) return;
    const seen = () => { void api('/api/keys/notice', { method: 'POST' }).then(() => client.invalidateQueries({ queryKey: ['keys'] })).catch(() => {}); };
    toast.info(t('keyAccess.signed'), {
      id: NOTICE, ...PLACE, duration: Infinity, description: t('keyAccess.signedBody'), onDismiss: seen,
      action: { label: t('keyAccess.signedOk'), onClick: seen },
    });
  }, [notice, client, t]);
  return null;
}

/** In Settings, under a provider's keys: the same explanation, for as long as it is true. `shared`: other projects use this key too. */
export function KeyAccessRow({ provider, mac, shared = false }: { provider: ProviderKeys; mac: boolean; shared?: boolean }) {
  const { t } = useI18n();
  const allow = useAllowKey(true);
  const values = { provider: provider.label };
  if (provider.access === 'asking') {
    return (
      <p className="flex items-start gap-2 px-4 py-3 text-sm md:px-5" role="status">
        <KeyRound className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span><span className="block font-medium">{t('keyAccess.asking', values)}</span><span className="block text-muted-foreground">{t(mac ? 'keyAccess.askingMac' : 'keyAccess.askingOther')}</span></span>
      </p>
    );
  }
  if (provider.access !== 'denied') return provider.background ? <BackgroundKeyRow provider={provider} use={provider.background} shared={shared} /> : null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm md:px-5">
      <p className="min-w-0 flex-1 basis-60"><span className="block font-medium">{t('keyAccess.denied', values)}</span><span className="block text-muted-foreground">{t(mac ? 'keyAccess.deniedMac' : 'keyAccess.deniedOther', values)}</span></p>
      <Button size="sm" variant="outline" disabled={allow.isPending} onClick={() => allow.mutate(provider.name)}><RotateCcw aria-hidden="true" />{t('keyAccess.retry')}</Button>
    </div>
  );
}

/** Whether background work may read the key by itself after a restart, and the way to end or allow that. */
function BackgroundKeyRow({ provider, use, shared }: { provider: ProviderKeys; use: NonNullable<ProviderKeys['background']>; shared: boolean }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const stop = useMutation({
    mutationFn: stopKey,
    onSuccess: () => toast.success(t('keyAccess.stopped')),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => Promise.all([['keys'], ['mind']].map((queryKey) => client.invalidateQueries({ queryKey }))),
  });
  const hint = t(`keyAccess.background.${use}`, { provider: provider.label });
  return (
    <Setting icon={KeyRound} label={t('keyAccess.background')} hint={shared ? `${hint} ${t('keyAccess.shared', { action: t(use === 'allowed' ? 'keyAccess.stop' : 'keyAccess.allow') })}` : hint}>
      {use === 'allowed'
        ? <Button size="sm" variant="outline" disabled={stop.isPending} onClick={() => stop.mutate(provider.name)}><Ban aria-hidden="true" />{t('keyAccess.stop')}</Button>
        : <AllowKeyButton provider={provider.name} />}
    </Setting>
  );
}

/** Beside the reason background work waits: lets the system ask for the key it needs. */
export function AllowKeyButton({ provider }: { provider: string }) {
  const { t } = useI18n();
  const allow = useAllowKey();
  return <Button size="sm" variant="outline" disabled={allow.isPending} onClick={() => allow.mutate(provider)}><KeyRound aria-hidden="true" />{t('keyAccess.allow')}</Button>;
}
