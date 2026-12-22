import { Download } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { GEMMA } from '../../embeddings/gemma-config';
import { useI18n } from '../i18n';
import { useLocalSetup } from '../local-ai-api';
import { filesize, LocalJobProgress } from './local-job-progress';

export function BuiltinModelSetup({ selected }: { selected: boolean }) {
  const { t, language } = useI18n();
  const setup = useLocalSetup('builtin');
  const status = setup.status.data;
  const busy = setup.start.isPending || status?.job.state === 'working';
  if (!selected && !busy) return null;
  return (
    <div className="space-y-3 p-3 md:px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-auto">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-sm">{GEMMA.name}</span>
            <Badge variant="secondary">{t('local.builtin')}</Badge>
            {selected && status?.downloaded && <Badge variant="success">{t('local.inUse')}</Badge>}
          </div>
          <div className="mt-1 flex items-center gap-2 text-muted-foreground text-xs">
            <a href={GEMMA.source} className="underline" target="_blank" rel="noreferrer">{t('local.modelCard')}</a>
            <a href={GEMMA.license} className="underline" target="_blank" rel="noreferrer">Apache 2.0</a>
          </div>
        </div>
        {status && !status.downloaded && <Badge variant="outline">{filesize(GEMMA.artifact.bytes, language)}</Badge>}
        {status && !status.downloaded && !busy && (
          <Button size="sm" disabled={busy} onClick={() => setup.start.mutate({ consent: true })}>
            <Download aria-hidden="true" />
            {t('local.downloadModel')}
          </Button>
        )}
      </div>
      <LocalJobProgress
        name={GEMMA.name} job={status?.job.state === 'done' ? undefined : status?.job} onCancel={() => setup.cancel.mutate()} cancelling={setup.cancel.isPending}
        error={setup.start.error ?? setup.status.error ?? setup.cancel.error}
      />
    </div>
  );
}
