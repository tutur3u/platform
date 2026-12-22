import { useQuery } from '@tanstack/react-query';
import { Download, Play } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useState } from 'react';
import { GEMMA } from '../../embeddings/gemma-config';
import { isLoopbackBaseURL, type ModelPurpose } from '../../local-ai/catalog';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';
import { settingsQuery } from '../settings-api';
import type { LocalProviderStatus } from '../types';
import { filesize, LocalJobProgress } from './local-job-progress';
import { LocalModelDiscovery } from './local-model-discovery';

const SITES = { ollama: 'https://ollama.com/download', lmstudio: 'https://lmstudio.ai/download' };
const TERMS = 'https://lmstudio.ai/terms';

export function LocalModelSetup({ provider }: { provider: LocalProviderStatus & { id: RuntimeId } }) {
  const { t, language } = useI18n();
  const setup = useLocalSetup(provider.id);
  const [vendorDownload, setVendorDownload] = useState(false);
  const [lastRequest, setLastRequest] = useState<Record<string, unknown> | null>(null);
  const status = setup.status.data;
  const busy = setup.start.isPending || status?.job.state === 'working';
  const running = provider.state === 'running';
  const mac = status?.macLocation;
  const repair = mac === 'legacy';
  const failure = status?.job.state === 'failed' ? status.job.error : undefined;
  const manual = mac === 'conflict' || failure === 'local_lmstudio_applications';
  const hideJob = (running && failure === 'local_lmstudio_enable_server') || (manual && !busy);
  const gemma = GEMMA[provider.id];
  const settings = useQuery(settingsQuery).data?.values;
  const current = settings?.['embeddings.provider'] === provider.id && settings['embeddings.model'] === gemma;
  const installed = provider.models.some((item) => item.id === gemma);
  const bytes = provider.id === 'ollama' ? GEMMA.ollamaBytes : GEMMA.artifact.bytes;
  const activeModel = status?.job.state === 'working' ? status.job.progress.model : undefined;
  const loopback = isLoopbackBaseURL(provider.baseURL);

  function runAction(body: Record<string, unknown>, isVendorDownload = false) {
    setVendorDownload(isVendorDownload);
    setLastRequest(body);
    setup.start.mutate(body);
  }

  function pull(model: string, use: ModelPurpose) {
    runAction({ action: 'pull', consent: true, model, purpose: use }, provider.id === 'lmstudio');
  }

  function useModel(model: string, use: ModelPurpose) {
    runAction({ action: 'use', model, purpose: use }, false);
  }

  return (
    <div className="space-y-3">
      {!running && !mac && status?.installed && !busy && (
        <p className="text-muted-foreground text-xs">
          {t('local.startWith')}{' '}
          <code className="rounded bg-muted px-1 py-0.5 font-mono">{provider.id === 'ollama' ? 'ollama serve' : 'lms server start'}</code>
        </p>
      )}
      {!running && !busy && mac && !status?.installed && !manual && (
        <p className="text-muted-foreground text-sm">{t(repair ? 'local.repairHint' : 'local.applicationsHint')}</p>
      )}
      {!running && !busy && manual && (
        <div className="space-y-1 text-sm">
          <p role="alert">{t('error.local_lmstudio_applications')}</p>
          <a className="underline" href={SITES.lmstudio} target="_blank" rel="noreferrer">{t('local.vendorDownload', { name: provider.label })}</a>
        </div>
      )}
      {!running && busy && (
        <p role="status" className="font-medium text-sm">
          {t(repair ? 'local.repairing' : status?.installed ? 'local.starting' : 'local.installing', { name: provider.label })}
        </p>
      )}
      {!running && status && !busy && mac !== 'conflict' && (
        status.installed ? (
          <Button variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5" onClick={() => runAction({ action: 'start' })}>
            <Play aria-hidden="true" />{t('local.start', { name: provider.label })}
          </Button>
        ) : status.installerBytes ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" className="h-auto max-w-full whitespace-normal py-1.5" onClick={() => runAction({ action: 'install', consent: true })}>
              <Download aria-hidden="true" />
              {t(repair ? 'local.repair' : 'local.install', { name: provider.label, size: filesize(status.installerBytes, language) })}
            </Button>
            {provider.id === 'lmstudio' && <a className="text-muted-foreground text-xs underline" href={TERMS} target="_blank" rel="noreferrer">{t('local.terms')}</a>}
          </div>
        ) : (
          <Button asChild variant="outline" size="sm">
            <a href={SITES[provider.id]} target="_blank" rel="noreferrer">{t('local.vendorDownload', { name: provider.label })}</a>
          </Button>
        )
      )}
      {running && (
        <div className="space-y-3">
          {settings && !current && (
            <details className="text-sm">
              <summary className="cursor-pointer rounded-sm font-medium focus-visible:outline-2">
                {t('local.switchEmbedding', { provider: provider.label })}
              </summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <a href={GEMMA.license} className="text-muted-foreground text-xs underline" target="_blank" rel="noreferrer">Apache 2.0</a>
                <Button
                  className="h-auto max-w-full whitespace-normal py-1.5 sm:ml-auto" variant="outline" size="sm" disabled={busy || !loopback}
                  onClick={() => {
                    if (installed) {
                      useModel(gemma, 'embeddings');
                    } else {
                      pull(gemma, 'embeddings');
                    }
                  }}
                >
                  {!installed && <Download aria-hidden="true" />}
                  {installed ? t('local.useModel') : t('local.downloadUse', { size: filesize(bytes, language) })}
                </Button>
              </div>
            </details>
          )}
          <LocalModelDiscovery
            provider={provider}
            settings={settings}
            busy={busy}
            activeModel={activeModel}
            onPull={pull}
            onUse={useModel}
          />
        </div>
      )}
      <LocalJobProgress
        name={provider.label}
        job={hideJob || (status?.job.state === 'done' && status.job.model === gemma) ? undefined : status?.job}
        onCancel={() => setup.cancel.mutate()}
        onRetry={
          !busy && (setup.status.error || (lastRequest && (setup.start.error || status?.job.state === 'failed')))
            ? () => {
                if (setup.status.error) void setup.status.refetch();
                else if (lastRequest) setup.start.mutate(lastRequest);
              }
            : undefined
        }
        cancelling={setup.cancel.isPending}
        error={setup.start.error ?? setup.status.error ?? setup.cancel.error}
        vendorDownload={vendorDownload}
      />
    </div>
  );
}
