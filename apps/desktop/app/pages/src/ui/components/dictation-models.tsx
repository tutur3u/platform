import { AudioLines, Cloud, Download, Laptop, Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { RadioGroup, RadioGroupItem } from '@tuturuuu/ui/radio-group';
import { type ReactNode, useId } from 'react';
import { LOCAL_SPEECH, SPEECH_MODELS, type SpeechModelId } from '../../voice/local-catalog';
import { useI18n } from '../i18n';
import { useLocalSpeech } from '../voice-local-api';
import type { Dictation } from '../voice-preferences';
import { DictationTest } from './dictation-test';
import { filesize, LocalJobProgress } from './local-job-progress';

/** What turns speech into text: each model on this Mac with its size, speed, download, test and removal, and Google. */
export function DictationModels({ value, onChange, testing, onTest }: {
  value: Dictation; onChange: (value: Dictation) => void; testing?: string; onTest: (model?: SpeechModelId) => void;
}) {
  const { t, language } = useI18n();
  const { status, download, cancel, remove } = useLocalSpeech();
  const data = status.data;
  const { job, jobModel } = data ?? {};
  const busy = job?.state === 'working' || download.isPending;
  const about = remove.error ? remove.variables : download.variables && (download.isPending || download.error) ? download.variables : jobModel;
  const error = download.error ?? cancel.error ?? remove.error;
  const downloaded = (id: Dictation) => data?.models.some((model) => model.id === id && model.downloaded);
  const get = (id: SpeechModelId) => {
    cancel.reset();
    remove.reset();
    // Whoever downloads a model wants to use it, unless another one works already or Google was chosen.
    if (value !== 'cloud' && !downloaded(value)) onChange(id);
    download.mutate(id);
  };
  const pace = (seconds: number) => seconds < 1 ? t('dictation.paceFast')
    : t('dictation.pace', { n: new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format(Math.round(seconds)) });
  return (<>
    {LOCAL_SPEECH && data && !data.supported && <p className="p-4 text-muted-foreground text-sm md:px-5">{t('voice.localUnsupported')}</p>}
    {status.error && <div className="p-4 md:px-5"><LocalJobProgress name={t('voice.model')} error={status.error} onCancel={() => {}} onRetry={() => void status.refetch()} /></div>}
    <RadioGroup aria-label={t('voice.model')} value={value} onValueChange={(next) => onChange(next as Dictation)} className="gap-0 divide-y">
      {(LOCAL_SPEECH || data?.supported ? SPEECH_MODELS : []).map(({ id, name, source, license, artifact }) => {
        const model = data?.models.find((item) => item.id === id);
        const working = busy && about === id;
        return (
          <Row key={id} value={id} title={name} hint={t(`voice.modelHint.${id}`)} place={<><Laptop aria-hidden="true" />{t('dictation.staysHere')}</>}
            facts={<>
              <span className="tabular-nums">{filesize(artifact.bytes, language)}</span>
              {model?.downloaded && <span>{model.pace ? pace(model.pace) : t('dictation.paceUnknown')}</span>}
              <a href={source} className="underline" target="_blank" rel="noreferrer" aria-label={`${t('local.modelCard')} · ${name}`}>{t('local.modelCard')}</a>
              <a href={license} className="underline" target="_blank" rel="noreferrer" aria-label={`Apache 2.0 · ${name}`}>Apache 2.0</a>
            </>}
            actions={data?.supported && model && (model.downloaded
              ? <>
                <Button size="sm" variant="secondary" aria-expanded={testing === id} aria-label={`${t('voice.testStart')} · ${name}`} disabled={remove.isPending}
                  onClick={() => onTest(testing === id ? undefined : id)}><AudioLines aria-hidden="true" />{t('voice.testStart')}</Button>
                <Button size="sm" variant="ghost" aria-label={`${t('voice.localRemove')} · ${name}`} disabled={busy || remove.isPending || testing === id}
                  onClick={() => { download.reset(); cancel.reset(); remove.mutate(id); }}><Trash2 aria-hidden="true" />{t('voice.localRemove')}</Button>
              </>
              : !working && <Button size="sm" variant={value === id ? 'default' : 'secondary'} disabled={busy} aria-label={`${t('local.downloadAction')} · ${name}`} onClick={() => get(id)}>
                <Download aria-hidden="true" />{t('local.downloadAction')}
              </Button>)}>
            {data?.unchecked && model?.downloaded && <p className="mt-1 text-muted-foreground text-sm">{t('voice.localUnchecked')}</p>}
            {about === id && (error || (job && job.state !== 'done' && job.state !== 'idle')) && (
              <div className="mt-3">
                <LocalJobProgress name={name} job={job} onCancel={() => cancel.mutate()} cancelling={cancel.isPending} onRetry={remove.error ? undefined : () => get(id)} error={error} />
              </div>
            )}
            {testing === id && model?.downloaded && <DictationTest key={id} model={id} onClose={() => onTest()} />}
          </Row>
        );
      })}
      <Row value="cloud" title={t('voice.optionCloud')} hint={t('dictation.cloudHint')} place={<><Cloud aria-hidden="true" />{t('dictation.goesToGoogle')}</>}
        facts={<><span>{t('voice.transcribeCost')}</span><span>{t('voice.training')}</span></>} />
    </RadioGroup>
  </>);
}

function Row({ value, title, hint, place, facts, actions, children }: {
  value: Dictation; title: string; hint: string; /** Where the sound goes. */ place: ReactNode; facts: ReactNode; actions?: ReactNode; children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="px-4 py-3 md:px-5" data-speech-model={value}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <label htmlFor={id} className="flex min-w-0 grow basis-64 cursor-pointer items-start gap-3 text-sm">
          <RadioGroupItem id={id} value={value} aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint ${id}-place`} className="mt-0.5" />
          <span className="min-w-0 space-y-0.5">
            <span id={`${id}-title`} className="block font-medium">{title}</span>
            <span id={`${id}-hint`} className="block text-muted-foreground">{hint}</span>
            <span id={`${id}-place`} className="flex items-start gap-1.5 [&>svg]:mt-0.5 [&>svg]:size-4 [&>svg]:shrink-0">{place}</span>
          </span>
        </label>
        {actions && <div className="flex flex-wrap items-center gap-1 pl-7 sm:pl-0">{actions}</div>}
      </div>
      <div className="pl-7">
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground text-xs">{facts}</div>
        {children}
      </div>
    </div>
  );
}
