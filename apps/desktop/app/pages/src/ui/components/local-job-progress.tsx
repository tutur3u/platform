import { RotateCcw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import type { LocalJob } from '../../local-ai/jobs';
import { ApiError } from '../api';
import { useI18n } from '../i18n';

export function filesize(bytes: number, language: string) {
  const unit = bytes >= 1_000_000_000 ? 'gigabyte' : bytes >= 1_000_000 ? 'megabyte' : bytes >= 1_000 ? 'kilobyte' : 'byte';
  const capacity = { gigabyte: 1_000_000_000, megabyte: 1_000_000, kilobyte: 1_000, byte: 1 }[unit];
  return new Intl.NumberFormat(language, {
    style: 'unit', unit, unitDisplay: 'short', maximumFractionDigits: 1,
  }).format(bytes / capacity);
}

export function LocalJobProgress({ name, job, onCancel, onRetry, cancelling, error, vendorDownload }: {
  name: string;
  job?: LocalJob;
  onCancel: () => void;
  onRetry?: () => void;
  cancelling?: boolean;
  error?: unknown;
  vendorDownload?: boolean;
}) {
  const { t, errorMessage, language } = useI18n();
  if (error || job?.state === 'failed') {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2">
        <p role="alert" className="min-w-0 flex-1 text-destructive text-sm">
          {errorMessage(error ?? new ApiError(job?.state === 'failed' ? job.error : 'generic'))}
        </p>
        {onRetry && (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw className="size-3.5" aria-hidden="true" />
            {t('app.retry')}
          </Button>
        )}
      </div>
    );
  }
  if (job?.state === 'cancelled') return <p role="status" className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{t('local.cancelled')}</p>;
  if (job?.state === 'done') return <p role="status" className="text-muted-foreground text-sm [overflow-wrap:anywhere]">{job.model ? t('local.selected', { model: job.model }) : t('local.setupFinished')}</p>;
  if (job?.state !== 'working') return null;
  const { completed, total, phase, model } = job.progress;
  const percent = total ? Math.min(100, Math.round((100 * completed) / total)) : undefined;
  const phaseLabel = phase ? t(`local.phase.${phase}`) : t('local.working');
  const progressText = total && percent !== undefined && phase !== 'verifying' && phase !== 'loading'
    ? t('local.downloadPercent', { completed: filesize(completed, language), total: filesize(total, language), percent })
    : phaseLabel;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/30 px-3 py-2" role="status">
      <div className="min-w-0 grow basis-36 space-y-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs">
          <span className="truncate font-medium font-mono text-foreground">{model ?? name}</span>
          <span className="text-muted-foreground tabular-nums">{progressText}</span>
        </div>
        <Progress
          value={total && phase !== 'verifying' && phase !== 'loading' ? Math.min(100, (100 * completed) / total) : null}
          aria-label={`${model ?? name} · ${t('local.progress')}`}
        />
      </div>
      <Button variant="outline" size="sm" aria-label={`${t(vendorDownload ? 'local.stopWaiting' : 'app.cancel')} · ${name}`} onClick={onCancel} disabled={cancelling}>{t(vendorDownload ? 'local.stopWaiting' : 'app.cancel')}</Button>
    </div>
  );
}
