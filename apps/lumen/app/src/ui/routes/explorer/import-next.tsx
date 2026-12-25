import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import { type ReactNode, useId } from 'react';
import { readersOf, termsOf } from '../../../mind/readers';
import type { MindStatus } from '../../../mind/types';
import { THINK, type WorkAction } from '../../../work/types';
import { AllowKeyButton } from '../../components/key-access';
import { useLimitText } from '../../components/daily-limit-text';
import { useRuns } from '../../components/model-runs';
import { WorkIcon } from '../../components/work-icon';
import { useI18n } from '../../i18n';
import { percentDone } from '../../lib/work-view';
import { mindStatusQuery, useMindSettings } from '../../mind-api';
import { useModelName } from '../../model-choice-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { useWork, useWorkAction, useWorkWords } from '../../work-api';

/** What models do with new records. Reading files and downloads have nothing to do with it. */
const THINKING = ['connect', 'compare', 'summary', 'questions'];

/**
 * What follows an import: it runs, or it says what it waits for, with the button that helps. Nothing is said once it is over.
 * A yes is asked for with everything it means beside the button.
 */
export function WhatComesNext({ over }: { over: boolean }) {
  const { t } = useI18n();
  const status = useQuery(mindStatusQuery).data;
  const { jobs } = useWork();
  const { says, why } = useWorkWords();
  const act = useWorkAction();
  const save = useMindSettings();
  const settings = useSettingsNavigation();
  if (!status) return null;
  const { ai } = status;
  const setup = <Button size="sm" onClick={() => settings.open('models', 'ask')}>{t('next.setup')}</Button>;
  if (!ai.models.other) return <Next action={setup}>{t('next.needsModel')}</Next>;
  if (!status.settings.running) return <Next action={<Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ running: true })}>{t('next.resume')}</Button>}>{t('next.paused')}</Next>;
  if (ai.state === 'off' || ai.state === 'ask') return <Yes status={status} />;
  if (over) return null;
  if (ai.elsewhere) return <Next action={setup}>{t('next.elsewhere')}</Next>;
  const job = jobs.find(({ kind, state }) => THINKING.includes(kind) && state === 'working') ?? jobs.find(({ kind }) => THINKING.includes(kind));
  // The line in the list of running work can be put away. What it waits for, or why it failed, stays true.
  const held = job ? undefined : ai.state === 'needs_key' ? 'needs_key' : ai.lastError;
  if (!job && !held) return <Next>{t('next.soon')}</Next>;
  const { id, can = [] } = job ?? { id: THINK, can: held === 'needs_key' ? ['stop'] as const : ['retry', 'stop'] as const };
  const has = (action: WorkAction) => (can as readonly WorkAction[]).includes(action);
  const words = job ? says(job) : held === 'needs_key' ? t('auto.ai.needs_key') : why({ why: held ?? undefined });
  return <Next icon={<WorkIcon sign={job?.state ?? 'attention'} percent={job && percentDone(job)} className="mt-0.5" />}
    action={<div className="flex flex-wrap items-center gap-2 empty:hidden">
      {(job?.why ?? held) === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
      {has('retry') && <Button size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id, action: 'retry' })}>{t('work.retry')}</Button>}
      {has('stop') && <Button size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ id, action: 'stop' })}>{t('work.stop')}</Button>}
    </div>}>{words}</Next>;
}

/** What a yes means, and the button for it. The yes says what was shown here, and Lumen starts nothing when that is not true any more. */
function Yes({ status: { ai, settings }, title }: { status: MindStatus; title?: string }) {
  const { t } = useI18n();
  const save = useMindSettings();
  const terms = termsOf(ai.models, settings);
  const again = ai.state === 'ask';
  return <Next title={title} action={<Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ ai: true, seen: terms })}>{t(again ? 'next.goOn' : 'next.start')}</Button>}>
    <p>{t(again ? 'next.changed' : 'next.about')}</p><Terms ai={ai} settings={settings} /></Next>;
}

/** Asks again where no import card does it: the model reads by itself only for the provider and place the yes was given for. */
export function AskAgain() {
  const { t } = useI18n();
  const status = useQuery(mindStatusQuery).data;
  return status?.ai.state === 'ask' && status.settings.running ? <Yes status={status} title={t('auto.set.ai')} /> : null;
}

/** Who would read, and where each one runs, in a line for each. */
export function useReaders(models?: MindStatus['ai']['models']) {
  const { t } = useI18n();
  const nameOf = useModelName(models?.links ?? null, models?.other ?? null);
  const runs = useRuns(models?.links, models?.other);
  return models ? [...new Set(readersOf(models).map((model) => t('next.reader', { model: nameOf(model), place: t(`find.place.${runs(model)}`, { provider: model.label }) }) + (model.address ? ` ${t('next.address', { address: model.address })}` : '')))] : [];
}

/** What is sent, to whom and how much in a day: the same settings the request will use. */
export function Terms({ ai, ai: { models }, settings, settings: { aiChats } }: Pick<MindStatus, 'ai' | 'settings'>) {
  const { t } = useI18n();
  const readers = useReaders(models);
  const limit = useLimitText();
  return <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground marker:text-muted-foreground">
    <li>{t('next.sends')}{aiChats && ` ${t('next.chats')}`}</li>
    {readers.map((line) => <li key={line}>{line}</li>)}
    <li>{limit({ ai, settings })}</li>
    <li>{t('next.stops')}</li>
  </ul>;
}

function Next({ title, icon, action, children }: { title?: string; icon?: ReactNode; action?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const id = useId();
  return <section aria-labelledby={id} data-import-next="" className="flex flex-wrap items-start gap-x-4 gap-y-3 rounded-lg bg-muted/50 px-3 py-3 sm:px-4">
    <div className="min-w-0 flex-1 basis-64 space-y-1">
      <h3 id={id} className="font-medium text-muted-foreground text-xs">{title ?? t('next.title')}</h3>
      <div role="status" className="flex items-start gap-2 [overflow-wrap:anywhere]">{icon}<div className="min-w-0 space-y-1.5">{children}</div></div>
    </div>
    {action}
  </section>;
}
