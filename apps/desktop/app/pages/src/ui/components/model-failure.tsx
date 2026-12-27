import { useQuery } from '@tanstack/react-query';
import { CircleAlert, RotateCcw, Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type { ReactNode } from 'react';
import { alternative, same } from '../../models/alternative';
import type { ModelJob } from '../../models/types';
import type { FinderModel } from '../../review/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { modelChoicesQuery, useModelName } from '../model-choice-api';
import { ModelHere } from './model-here';

/** What happened when a model did not finish, in the place where it was asked, with the same model again or another one. */
export function ModelFailure({ job, model, error, title, says, picked, onPick, onRun, records = job !== 'generate', limit, disabled, children }: {
  job: ModelJob;
  /** The model that failed. */
  model: FinderModel;
  /** An error, or its code. */
  error: unknown;
  /** Instead of "NAME gave no suggestions". */
  title?: string;
  /** Instead of the usual words for the error. */
  says?: string;
  /** What the person picked since. */
  picked?: FinderModel;
  /** Shows the picker here too. Leave it out where one is on screen already. */
  onPick?: (model: FinderModel) => void;
  onRun: (model: FinderModel) => void;
  /** Whether records are sent. */
  records?: boolean;
  /** Said when either button would use a cloud whose daily limit is reached. */
  limit?: string;
  disabled?: boolean;
  /** More about it, such as what is kept. */
  children?: ReactNode;
}) {
  const { t, errorMessage } = useI18n();
  const { data } = useQuery(modelChoicesQuery);
  const problem = typeof error === 'string' ? new ApiError(error) : error;
  const own = picked && !same(picked, model) ? picked : undefined;
  const other = own ?? alternative(data?.models ?? [], model, problem instanceof ApiError ? problem.code : '');
  const nameOf = useModelName(model, other);
  const elsewhere = other && other.place !== 'device' && other.provider !== model.provider;
  return (
    <div className="w-full min-w-0 space-y-2 rounded-lg border bg-muted/40 p-3 text-sm" data-model-failure="">
      <div role="alert" className="flex gap-2">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 [overflow-wrap:anywhere]"><p className="font-medium">{title ?? t(`here.failed.${job}`, { name: nameOf(model) })}</p><p>{says ?? errorMessage(problem)}</p>{children}</div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {other && <Button type="button" size="sm" className="h-8 min-w-0 max-w-full" disabled={disabled} onClick={() => onRun(other)}><Sparkles aria-hidden="true" /><span className="min-w-0 truncate">{t('here.tryOther', { name: nameOf(other) })}</span></Button>}
        {!own && <Button type="button" size="sm" variant="outline" className="h-8" disabled={disabled} onClick={() => onRun(model)}><RotateCcw aria-hidden="true" />{t('here.again')}</Button>}
        {onPick && <ModelHere job={job} value={own ?? model} onChange={onPick} disabled={disabled} />}
      </div>
      {elsewhere && <p className="text-muted-foreground text-xs">{t(records ? 'here.goesTo.records' : 'here.goesTo.request', { name: nameOf(other), provider: other.label })}</p>}
      {limit && [model, other].some((item) => item?.place === 'cloud') && <p className="text-xs">{limit}</p>}
    </div>
  );
}
