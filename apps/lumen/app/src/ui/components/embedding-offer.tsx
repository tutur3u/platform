import { useQuery } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons/lucide';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useState } from 'react';
import { GEMMA } from '../../embeddings/gemma-config';
import { isLoopbackBaseURL } from '../../local-ai/catalog';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';
import { readPreference, writePreference } from '../preferences';
import type { ProviderInfo } from '../types';
import { filesize, LocalJobProgress } from './local-job-progress';
import { localStatusQuery } from './model-picker';

const DISMISSED = 'lumen.embeddingOffer';

/** One line under the model that finds related records, when the app already in use there can run a better one. */
export function EmbeddingOffer({ provider, model }: { provider: ProviderInfo & { id: 'ollama' | 'lmstudio' }; model: string }) {
  const { t, language } = useI18n();
  const setup = useLocalSetup(provider.id);
  const local = useQuery(localStatusQuery(provider.id)).data;
  const [asking, setAsking] = useState(false);
  const [hidden, setHidden] = useState(() => readPreference(DISMISSED) === GEMMA.model);
  const target = GEMMA[provider.id];
  const job = setup.status.data?.job;
  const working = setup.start.isPending || job?.state === 'working';
  if (hidden || model === target || local?.state !== 'running' || !isLoopbackBaseURL(local.baseURL)) return null;
  const installed = local.models.some((item) => item.id === target);
  const size = filesize(provider.id === 'ollama' ? GEMMA.ollamaBytes : GEMMA.artifact.bytes, language);
  const name = GEMMA.name;
  return (
    <div className="space-y-2 px-4 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Tooltip>
          <TooltipTrigger asChild><span tabIndex={0} className="min-w-0 flex-1 rounded-sm text-muted-foreground">{t('offer.line', { name })}</span></TooltipTrigger>
          <TooltipContent>{t(local.linked ? 'models.linkedState' : 'offer.why')}</TooltipContent>
        </Tooltip>
        <Button size="sm" variant="outline" className="h-7" disabled={working} onClick={() => setAsking(true)}>{t('offer.switch')}</Button>
        <Button size="icon" variant="ghost" className="size-7" disabled={working} aria-label={t('offer.dismiss')} title={t('offer.dismiss')}
          onClick={() => { writePreference(DISMISSED, GEMMA.model); setHidden(true); }}><X aria-hidden="true" /></Button>
      </div>
      {setup.start.error && <LocalJobProgress name={provider.label} error={setup.start.error} onCancel={() => setup.cancel.mutate()} />}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('offer.title', { name })}</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <ul className="list-disc space-y-1 pl-5">
                <li>{local.linked ? t('models.linkedState') : t('offer.runs', { provider: provider.label })}</li>
                <li>{installed ? t('offer.installed') : t('offer.download', { size })} <a href={GEMMA.license} className="underline" target="_blank" rel="noreferrer">Apache 2.0</a></li>
                <li>{t('offer.index')}</li>
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('app.cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={() => setup.start.mutate(installed
              ? { action: 'use', model: target, purpose: 'embeddings' }
              : { action: 'pull', consent: true, model: target, purpose: 'embeddings' })}>{t('offer.switch')}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
