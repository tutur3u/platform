import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type MouseEvent, useEffect, useId, useRef, useState } from 'react';
import { cloudModel, cloudProvider } from '../../embeddings/cloud-models';
import type { CloudOffer, IndexStatus } from '../../embeddings/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import { sourcePart } from '../lib/model-sources';
import { usd } from '../model-catalog-api';
import { useSettingsNavigation } from '../settings-navigation';
import { Fact } from './icon-fact';
import { IndexLine, IndexState } from './index-state';
import { ProviderMark } from './provider-mark';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const PATH = '/api/embeddings/cloud';
const CENT = 0.01;
/** How long the question is on screen before it can be answered. */
const READ_MS = 1_000;

/** Changes the index on the internet, then shows everything that depends on it again. */
function useCloudIndex() {
  const client = useQueryClient();
  const { errorMessage } = useI18n();
  return useMutation({
    // Stop names what it ends, because Lumen may have put that index in use since this page last asked.
    mutationFn: ({ stop, provider, model }: { provider: string; model: string; stop?: boolean }) => stop
      ? api<IndexStatus>(`/api/embeddings/next?${new URLSearchParams({ provider, model })}`, { method: 'DELETE' })
      : api<IndexStatus>(PATH, { method: 'POST', body: { provider, model, consent: true } }),
    onSuccess: (status) => client.setQueryData(['embeddings'], status),
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: () => { for (const key of ['embeddings', 'settings', 'related', 'embeddings-cloud']) void client.invalidateQueries({ queryKey: [key] }); },
  });
}

/**
 * The second click of a double click, or the release of a press that began before, can land on a button that has just
 * appeared under the pointer. So the button works a moment after `shown` is on screen, and only for a press that began
 * on it after that. Keys and screen readers click without a press (`detail` 0), and need no more than the moment.
 */
function useDeliberate(shown: string | undefined, act: () => void) {
  const [read, setRead] = useState<string>();
  const pressed = useRef(false);
  useEffect(() => {
    setRead(undefined);
    const timer = setTimeout(() => setRead(shown), READ_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  const ready = shown !== undefined && read === shown;
  return {
    disabled: !ready,
    onPointerDown: () => { pressed.current = ready; },
    onClick: (event: MouseEvent) => {
      const meant = ready && (event.detail === 0 || pressed.current);
      pressed.current = false;
      if (meant) act();
      // Keeps the question open.
      else event.preventDefault();
    },
  };
}

/** Asked once, before the first record leaves this computer: what goes where, and what it costs. */
export function CloudConfirm({ provider, model, onClose }: { provider: string; model?: string; onClose: () => void }) {
  const { t, language, errorMessage } = useI18n();
  const id = useId();
  const settings = useSettingsNavigation();
  const known = cloudProvider(provider)!;
  const offers = useQuery({ queryKey: ['embeddings-cloud'], queryFn: () => api<CloudOffer[]>(PATH), staleTime: 0, gcTime: 0 });
  const offer = offers.data?.find((item) => item.provider === provider);
  const [chosen, setChosen] = useState(cloudModel(provider, model)?.id ?? known.models[0]!.id);
  const cloud = useCloudIndex();
  const found = offer?.models.find((item) => item.id === chosen);
  const agree = useDeliberate(found?.id, () => cloud.mutate({ provider, model: chosen }));
  const { company, label } = known;
  const cost = found && (found.costUsd > 0 && found.costUsd < CENT ? t('cloudIndex.less', { cost: usd(CENT, language) }) : t('cloudIndex.about', { cost: usd(Math.ceil(found.costUsd / CENT) * CENT, language) }));
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      {/* The Enter that chose this in the list must not also press the button that would get the focus. */}
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto outline-none" onOpenAutoFocus={(event) => { event.preventDefault(); (event.currentTarget as HTMLElement).focus(); }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('cloudIndex.title', { company })}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3 text-left">
              {offer?.key === false ? <p>{t('cloudIndex.key', { name: label })}</p> : (
                <ul className="list-disc space-y-1 pl-5">
                  {found && <li>{t('cloudIndex.records', { n: new Intl.NumberFormat(language).format(found.records), company, host: known.host })} {t('cloudIndex.cost', { cost: cost! })}</li>}
                  <li>{t('cloudIndex.later')}</li>
                  <li>{t('cloudIndex.tier', { company })} <a href={known.terms} className="underline" target="_blank" rel="noreferrer">{t('cloudIndex.terms')}</a></li>
                  <li>{t('cloudIndex.end')}</li>
                  <li>{t('cloudIndex.now')}</li>
                </ul>
              )}
              {offers.error && <p role="alert" className="text-destructive">{errorMessage(offers.error)}</p>}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {offer?.key && (
          <div className="grid gap-1.5 text-sm">
            <label htmlFor={`${id}-model`}>{t('cloudIndex.model')}</label>
            <Select value={chosen} onValueChange={setChosen}>
              <SelectTrigger id={`${id}-model`} className="w-full min-w-0"><SelectValue placeholder={t('models.choose')} /></SelectTrigger>
              <SelectContent>{offer.models.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
          {offer?.key === false
            ? <AlertDialogAction onClick={() => settings.open('models', sourcePart(provider))}>{t('cloudIndex.addKey')}</AlertDialogAction>
            : <AlertDialogAction {...agree} disabled={agree.disabled || cloud.isPending}>{t('cloudIndex.confirm', { company })}</AlertDialogAction>}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The index being built on the internet while the one above it stays in use. */
export function NextIndex({ next }: { next: NonNullable<IndexStatus['next']> }) {
  const { t } = useI18n();
  const cloud = useCloudIndex();
  const label = cloudProvider(next.provider)?.label ?? next.provider;
  const name = cloudModel(next.provider, next.model)?.name ?? next.model;
  return (
    <div role="group" aria-label={name} title={t('cloudIndex.next', { name })}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
        <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={next.provider} /><span className="min-w-0 [overflow-wrap:anywhere]">{name}</span></span>
        <Fact icon={Cloud} text={t('models.cloudWord')} tip={`${t('models.cloudState', { name: label })} ${t('cloudIndex.next', { name })}.`} />
        <div className="flex min-w-0 grow basis-48 flex-wrap items-center gap-2"><IndexState status={next} /></div>
        <Button type="button" size="sm" variant="outline" className="h-7" aria-label={`${t('cloudIndex.stop')} · ${name}`} disabled={cloud.isPending} onClick={() => cloud.mutate({ provider: next.provider, model: next.model, stop: true })}>{t('cloudIndex.stop')}</Button>
      </div>
      <IndexLine status={next} name={name} />
    </div>
  );
}
