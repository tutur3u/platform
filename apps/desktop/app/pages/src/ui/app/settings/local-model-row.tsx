import { ArrowUpRight } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import type {
  LocalMachine,
  LocalModel,
  LocalService,
  LocalWork,
} from '../../../../../src/shared/local-models';
import { filesize } from '../../components/local-job-progress';
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import {
  fitOf,
  type LocalChanging,
  localModels,
  localWordsFor,
  nameOfModel,
} from './local-models-calls';
import { LocalRow, RowMenu } from './local-row';

/** Opens in the browser. The app gets nothing from there itself. */
const OLLAMA = 'https://ollama.com/download';

/** A model on this Mac. What it can do is in its menu. */
export function ModelRow({
  service,
  model,
  machine,
  work,
  changing: { isBusy, problem, change },
}: {
  service: LocalService;
  model: LocalModel;
  machine: LocalMachine;
  work: LocalWork;
  changing: LocalChanging;
}) {
  const { t, language } = useI18n();
  const name = nameOfModel(service.id, model);
  const about = `${service.id}/${model.id}`;
  const load = work.loads.find(
    (one) => one.service === service.id && one.model === model.id
  );
  const fit = model.isOn ? null : fitOf(model, machine);
  const failure =
    problem?.about === about
      ? problem.words
      : load?.state === 'failed' && !model.isOn
        ? localWordsFor(load.code ?? '')
        : null;
  const status = [
    service.label,
    model.sizeBytes ? filesize(model.sizeBytes, language) : '',
    load?.state === 'working'
      ? // loading-text-allowed: what the model does, and not a page on its way
        t('localModels.loadingOne')
      : model.isOn
        ? t('localModels.loaded')
        : fit
          ? t(`localModels.fit.${fit}`)
          : '',
  ];
  const target = { service: service.id, model: model.id };
  const act = (name: 'load' | 'unload' | 'delete') => () =>
    void change(about, () => localModels[name](target));
  const open = () => void change(about, () => localModels.open(service.id));
  const isTaken = work.busy.includes(service.id);
  return (
    <LocalRow
      name={name}
      status={failure ? t(failure) : status.filter(Boolean).join(' · ')}
      isProblem={failure !== null}
    >
      {failure && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isBusy || isTaken}
          onClick={act(model.isOn ? 'unload' : 'load')}
        >
          {t('app.retry')}
        </Button>
      )}
      <RowMenu
        label={t('localModels.actions', { model: name })}
        isBusy={isBusy}
      >
        <DropdownMenuItem
          disabled={isTaken}
          onSelect={act(model.isOn ? 'unload' : 'load')}
        >
          {t(model.isOn ? 'localModels.unload' : 'localModels.load')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {service.id === 'ollama' ? (
          <DropdownMenuItem
            variant="destructive"
            // One in memory may be answering, so it is unloaded first.
            disabled={isTaken || model.isOn || load?.state === 'working'}
            onSelect={act('delete')}
          >
            {t('localModels.delete')}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={open}>
            {t('localModels.deleteThere', { service: service.label })}
          </DropdownMenuItem>
        )}
      </RowMenu>
    </LocalRow>
  );
}

/** A service whose models can't be shown, and the way to change that. */
export function ServiceRow({
  service: { id, label, state },
  work,
  changing: { isBusy, problem, change },
}: {
  service: LocalService;
  work: LocalWork;
  changing: LocalChanging;
}) {
  const { t } = useI18n();
  // One app for models is enough, so a second one is not asked for.
  if (state === 'running' || (state === 'missing' && id !== 'ollama'))
    return null;
  const failure = problem?.about === id ? problem.words : null;
  return (
    <LocalRow
      name={label}
      status={t(failure ?? `localModels.${state}`)}
      isProblem={failure !== null}
    >
      {state === 'missing' && (
        <Button asChild size="sm" variant="outline">
          <a href={OLLAMA} target="_blank" rel="noreferrer">
            {t('localModels.getApp', { service: label })}
            <ArrowUpRight aria-hidden="true" />
          </a>
        </Button>
      )}
      {state === 'stopped' && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isBusy || work.busy.includes(id)}
          onClick={() => void change(id, () => localModels.start(id))}
        >
          {t('localModels.start')}
        </Button>
      )}
    </LocalRow>
  );
}
