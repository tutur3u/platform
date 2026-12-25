import { useQuery } from '@tanstack/react-query';
import { CircleAlert, Lightbulb, Link2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { same } from '../../models/alternative';
import { KEPT_JOBS, type KeptJob } from '../../models/types';
import { useI18n } from '../i18n';
import { modelChoicesQuery, useKeepModel, useModelName } from '../model-choice-api';
import type { SettingValues } from '../settings-api';
import { Fact } from './icon-fact';
import { ModelPlace } from './model-here';
import { ProviderMark } from './provider-mark';

const ICONS = { suggest: Lightbulb, connect: Link2 } as const;

/** The models kept for one place alone, each with a way back to the one for questions. Nothing when none is kept. */
export function KeptModels({ values }: { values: SettingValues }) {
  return KEPT_JOBS.map((job) => {
    const provider = values[`default.${job}.provider`];
    return provider && <li key={job}><KeptRow job={job} provider={provider} model={values[`default.${job}.model`] ?? ''} /></li>;
  });
}

function KeptRow({ job, provider, model }: { job: KeptJob; provider: string; model: string }) {
  const { t } = useI18n();
  const keep = useKeepModel(job);
  const { data, isFetching } = useQuery(modelChoicesQuery);
  const what = t(`here.job.${job}`);
  // Without a model of its own name, the usual one of the source is meant. The server knows which that is.
  const now = data?.usual[job];
  const kept = now?.provider === provider && (!model || now.model === model) ? now : undefined;
  const nameOf = useModelName(kept);
  // Right after a model was kept, the list from before is still there for a moment.
  const ready = !data || (kept ? data.models.some((item) => same(item, kept)) : isFetching);
  const back = (button: HTMLElement) => {
    const list = button.closest('ul');
    return keep.mutateAsync(null).then(() => {
      // The row goes away, so the keyboard goes on at the model used instead, unless it went elsewhere meanwhile.
      const at = document.activeElement;
      if (at === button || at?.contains(list)) list?.querySelector<HTMLElement>('[data-job="ask"] [aria-expanded]')?.focus();
    }, () => {});
  };
  return (
    <div className="model-row model-job" role="group" aria-label={what} data-job={job}>
      <div className="model-job-name"><Fact icon={ICONS[job]} tip={t(`here.jobHint.${job}`)} /><span className="min-w-0">{what}</span></div>
      <div className="model-job-model model-row-name">
        <span className="inline-flex min-w-0 items-center gap-2"><ProviderMark provider={provider} /><span className="min-w-0 [overflow-wrap:anywhere]" title={kept?.model ?? model}>{nameOf(kept ?? { provider, model })}</span></span>
        {kept && <ModelPlace provider={kept.provider} place={kept.place} />}
        {!ready && <Fact icon={CircleAlert} tone="warning" text={t('models.notReady')} tip={kept ? t(kept.place === 'cloud' ? 'models.notReadyCloud' : 'models.notReadyLocal', { name: kept.label }) : t('models.notReady')} />}
      </div>
      <div className="model-row-actions">
        <Button type="button" size="sm" variant="outline" className="h-8" disabled={keep.isPending} aria-label={`${what}: ${t('here.same')}`} onClick={(event) => void back(event.currentTarget)}>{t('here.same')}</Button>
      </div>
    </div>
  );
}
