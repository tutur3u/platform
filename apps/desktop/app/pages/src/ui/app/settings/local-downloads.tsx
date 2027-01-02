import { Pause, Play, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import type { LocalDownload } from '../../../../../src/shared/local-models';
import { filesize } from '../../components/local-job-progress';
import { DropdownMenuItem } from '../../components/single-line-menu';
import { useI18n } from '../../i18n';
import {
  type LocalChanging,
  localModels,
  localWordsFor,
  nameOfModel,
} from './local-models-calls';
import { IconButton, LocalRow, RowMenu } from './local-row';

/** One download. Only Ollama can stop and go on later from where it was. */
export function DownloadRow({
  download,
  serviceLabel,
  changing: { isBusy, problem, change },
}: {
  download: LocalDownload;
  serviceLabel: string;
  changing: LocalChanging;
}) {
  const { t, language } = useI18n();
  const { service, model, state, completed, total, phase } = download;
  const name = nameOfModel(service, { id: model });
  const about = `${service}/${model}`;
  const canPause = service === 'ollama';
  const size = (bytes: number) => filesize(bytes, language);
  const amount = total
    ? t('localModels.of', { done: size(completed), all: size(total) })
    : '';
  const left = () => {
    const { secondsLeft, stalled } = download;
    if (stalled) return t('localModels.stalled');
    if (secondsLeft === undefined) return '';
    return secondsLeft < 60
      ? t('localModels.underMinute')
      : t('localModels.minutes', { n: Math.ceil(secondsLeft / 60) });
  };
  const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ');
  const status = () => {
    if (state === 'paused') return joined(t('localModels.paused'), amount);
    if (phase === 'downloading') return joined(amount, left());
    if (phase === 'verifying' || phase === 'loading')
      return t('localModels.checking');
    return t('localModels.preparing');
  };
  const failure =
    problem?.about === about
      ? problem.words
      : state === 'failed'
        ? (localWordsFor(download.code ?? '') ?? 'localModels.failed')
        : null;
  const act = (work: 'download' | 'pause' | 'forget') => () =>
    void change(about, () => localModels[work](download));
  const isWorking = state === 'working';
  return (
    <LocalRow
      name={name}
      status={failure ? t(failure) : status()}
      isProblem={failure !== null}
      below={
        !failure && (
          <Progress
            className="mt-2 h-1.5"
            value={total ? Math.min(100, (100 * completed) / total) : null}
            aria-label={t('localModels.progress', { model: name })}
          />
        )
      }
    >
      {isWorking && canPause && (
        <IconButton
          label={t('localModels.pause', { model: name })}
          isBusy={isBusy}
          onClick={act('pause')}
        >
          <Pause aria-hidden="true" />
        </IconButton>
      )}
      {!isWorking &&
        (failure ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={isBusy}
            onClick={act('download')}
          >
            {t('app.retry')}
          </Button>
        ) : (
          <IconButton
            label={t('localModels.resume', { model: name })}
            isBusy={isBusy}
            onClick={act('download')}
          >
            <Play aria-hidden="true" />
          </IconButton>
        ))}
      {isWorking && !canPause ? (
        <RowMenu
          label={t('localModels.actions', { model: name })}
          isBusy={isBusy}
        >
          <DropdownMenuItem
            onSelect={() => void change(about, () => localModels.open(service))}
          >
            {t('localModels.open', { service: serviceLabel })}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={act('forget')}>
            {t('localModels.stopWaiting')}
          </DropdownMenuItem>
        </RowMenu>
      ) : (
        <IconButton
          label={t('localModels.cancel', { model: name })}
          isBusy={isBusy}
          onClick={act('forget')}
        >
          <X aria-hidden="true" />
        </IconButton>
      )}
    </LocalRow>
  );
}
