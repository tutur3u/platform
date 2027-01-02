import { ChevronDown, Download } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { useState } from 'react';
import type {
  LocalModelsState,
  LocalService,
  LocalWork,
} from '../../../../../src/shared/local-models';
import { CURATED_LOCAL_MODELS } from '../../../local-ai/catalog';
import { recommend } from '../../../local-ai/recommendations';
import { filesize } from '../../components/local-job-progress';
import { useI18n } from '../../i18n';
import { fitOf, type LocalChanging, localModels } from './local-models-calls';
import { LocalRow } from './local-row';

/**
 * The models for chat that this service can get, from the list that comes with
 * the app: what suits this Mac first, then the small before the large. Nothing
 * is asked on the internet for it.
 */
export function offeredBy(
  service: LocalService,
  { machine }: Pick<LocalModelsState, 'machine'>,
  work: Pick<LocalWork, 'downloads'>
) {
  const has = new Set(
    [
      ...service.models.map(({ id }) => id),
      ...work.downloads
        .filter((one) => one.service === service.id)
        .map(({ model }) => model),
    ].map((id) => id.toLowerCase())
  );
  const { best } = recommend('write', service.id, machine, [...has]);
  return CURATED_LOCAL_MODELS.filter(
    ({ id, runtime, tier }) =>
      runtime === service.id &&
      tier !== 'embeddings' &&
      !has.has(id.toLowerCase())
  )
    .map((one) => ({
      ...one,
      fit: fitOf(one, machine),
      isBest: one.id === best?.id,
    }))
    .sort(
      (a, b) => Number(b.isBest) - Number(a.isBest) || a.sizeBytes - b.sizeBytes
    );
}

type Offered = ReturnType<typeof offeredBy>[number];

/** Gets one more model. Its size and whether it fits are said before it starts. */
export function DownloadChoice({
  service,
  state,
  work,
  changing: { isBusy, problem, change },
}: {
  service: LocalService;
  state: LocalModelsState;
  work: LocalWork;
  changing: LocalChanging;
}) {
  const { t, language } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const [isMore, setIsMore] = useState(false);
  const isTaken = work.busy.includes(service.id);
  const offered = offeredBy(service, state, work);
  const tooBig = offered.filter(({ fit }) => fit === 'tooBig');
  const row = ({ id, name, sizeBytes, fit, isBest }: Offered) => {
    const about = `${service.id}/${id}`;
    const failure = problem?.about === about ? problem.words : null;
    const status = [
      filesize(sizeBytes, language),
      // The line above the large ones says it for all of them.
      fit && fit !== 'tooBig' ? t(`localModels.fit.${fit}`) : '',
      isBest ? t('localModels.suggested') : '',
    ];
    const start = async () => {
      const target = { service: service.id, model: id };
      if (await change(about, () => localModels.download(target)))
        setIsOpen(false);
    };
    return (
      <LocalRow
        key={id}
        name={name}
        status={failure ? t(failure) : status.filter(Boolean).join(' · ')}
        isProblem={failure !== null}
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-label={t('localModels.downloadOne', { model: name })}
          disabled={isBusy || isTaken || fit === 'tooBig'}
          onClick={() => void start()}
        >
          {t(failure ? 'app.retry' : 'localModels.download')}
        </Button>
      </LocalRow>
    );
  };
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        setIsOpen(next);
        setIsMore(false);
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="ghost">
          <Download aria-hidden="true" />
          {t('localModels.get')}
        </Button>
      </DialogTrigger>
      <DialogContent className="flex max-h-[80vh] flex-col gap-4 sm:max-w-lg">
        <div className="space-y-1 pr-8">
          <DialogTitle>{t('localModels.get')}</DialogTitle>
          <DialogDescription>
            {t(isTaken ? 'localModels.local_job_busy' : 'localModels.getHint', {
              service: service.label,
            })}
          </DialogDescription>
        </div>
        <div className="min-h-0 divide-y overflow-y-auto rounded-xl border bg-card">
          {offered.filter(({ fit }) => fit !== 'tooBig').map(row)}
          {tooBig.length > 0 && (
            <button
              type="button"
              aria-expanded={isMore}
              onClick={() => setIsMore(!isMore)}
              className="flex min-h-12 w-full items-center justify-between gap-4 px-4 py-3 text-left text-muted-foreground text-sm hover:text-foreground md:px-5"
            >
              {t('localModels.tooBigCount', { n: tooBig.length })}
              <ChevronDown
                aria-hidden="true"
                className={`size-4 shrink-0 ${isMore ? 'rotate-180' : ''}`}
              />
            </button>
          )}
          {isMore && tooBig.map(row)}
        </div>
      </DialogContent>
    </Dialog>
  );
}
