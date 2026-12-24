import { useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useId, useState } from 'react';
import { termsOf } from '../../../mind/readers';
import type { BriefView } from '../../../mind/types';
import { openBubble } from '../../bubble';
import { DateText, useDates } from '../../components/date-text';
import { AllowKeyButton } from '../../components/key-access';
import { Panel } from '../../components/panel';
import { Small } from '../../components/record-guidance-row';
import { RecordLink } from '../../components/record-link';
import { useI18n } from '../../i18n';
import { useStepActions } from '../../lib/use-step-actions';
import { importResultQuery } from '../../import-api';
import { AskAgain, useReaders } from '../explorer/import-next';
import { mindStatusQuery, overviewQuery, useMindAction, useMindSettings } from '../../mind-api';
import { useSettingsNavigation } from '../../settings-navigation';

/** Points shown at first, so the whole is read in about ten seconds. */
const FIRST = 3;

/** The summary, or a line on when there will be one. A summary whose points all lead to deleted records may have nothing left to say, until one of them is back. */
export function BigPicture({ brief }: { brief: BriefView | null }) {
  const status = useQuery(mindStatusQuery).data;
  // While everything is paused, the line below says that first.
  const state = status?.ai.state === 'ask' && !status.settings.running ? undefined : status?.ai.state;
  const result = useQuery(importResultQuery).data?.result;
  // The card of an import asks for the same yes, and says more about it.
  const asked = Boolean(result?.read);
  return <>
    {state === 'ask' && !asked && <div className="text-sm"><AskAgain /></div>}
    {brief && (brief.lead || brief.points.length > 0) ? <BriefPanel brief={brief} /> : state !== 'ask' && !(state === 'off' && asked) && <NoBrief gone={brief !== null} />}
  </>;
}

/** What matters now: one sentence and a few points, with the questions beside them. Nothing in it is ever cut. */
function BriefPanel({ brief }: { brief: BriefView }) {
  const { t } = useI18n();
  const dates = useDates();
  const id = useId();
  const [all, setAll] = useState(false);
  const { lead, points, questions } = brief;
  const [before, after] = t('guidance.due', { when: '\n' }).split('\n');
  return (
    <Panel title={t('home.brief')}>
      <div className={cn('grid gap-x-8 gap-y-5 text-sm', questions.length > 0 && 'lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]')}>
        <div className="min-w-0 space-y-3">
          {lead && <p className="max-w-prose text-base leading-relaxed [overflow-wrap:anywhere]">{lead}</p>}
          {points.length > 0 && <ul id={`${id}-points`} className="max-w-prose list-disc space-y-1.5 pl-5 marker:text-muted-foreground">
            {(all ? points : points.slice(0, FIRST)).map(({ topic, text, record, day }) => <li key={topic + text} className="leading-relaxed [overflow-wrap:anywhere]">
              <strong className="font-semibold">{record ? <RecordLink record={record} plain className="font-semibold underline decoration-muted-foreground/50 underline-offset-4">{topic}</RecordLink> : topic}</strong>
              <span className="text-muted-foreground"> · </span>{text}
              {day && ' '}{day && <span className="inline-block text-muted-foreground text-xs">{day.due && before}<DateText value={day.date} />{day.due && after}</span>}</li>)}
          </ul>}
        </div>
        {questions.length > 0 && <Questions questions={questions} />}
      </div>
      <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {points.length > FIRST && <Button type="button" size="sm" variant="outline" className="h-7 px-2.5" aria-expanded={all} aria-controls={`${id}-points`}
          onClick={() => setAll(!all)}>{t(all ? 'home.less' : 'home.more')}</Button>}
        <p className="text-muted-foreground text-xs">{t('home.briefBy', { model: brief.model, date: dates.full(brief.ts) })}</p>
      </footer>
    </Panel>
  );
}

function Questions({ questions }: { questions: string[] }) {
  const { t } = useI18n();
  const id = useId();
  const { dismissQuestion, busy } = useStepActions();
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-1">
      <h3 id={id} className="font-medium">{t('home.questions')}</h3>
      <ul>{questions.map((question) => <li key={question} className="flex items-start gap-1">
        <button type="button" onClick={() => openBubble(`${question}\n`)}
          className="min-w-0 flex-1 rounded-sm py-1 text-left [overflow-wrap:anywhere] text-muted-foreground hover:text-foreground hover:underline">{question}</button>
        <Small label={`${t('home.questionDrop')}: ${question}`} hint={t('home.questionDrop')} disabled={busy} onClick={() => dismissQuestion(question)}><X aria-hidden="true" /></Small>
      </li>)}</ul>
    </section>
  );
}

/** One line in the place of the summary: when it comes, or what it needs first. */
function NoBrief({ gone }: { gone: boolean }) {
  const { t } = useI18n();
  const dates = useDates();
  const client = useQueryClient();
  const id = useId();
  const status = useQuery(mindStatusQuery).data;
  const save = useMindSettings();
  const action = useMindAction();
  const settings = useSettingsNavigation();
  const readers = useReaders(status?.ai.models);
  // A pass that only wrote the summary changes nothing else, so nobody else tells the page.
  const pass = status?.lastPass?.at;
  useEffect(() => { if (pass) void client.invalidateQueries({ queryKey: overviewQuery.queryKey }); }, [client, pass]);
  if (!status) return null;
  const { ai, phase } = status;
  const elsewhere = ai.state !== 'off' && status.settings.running && ai.elsewhere;
  const words = () => {
    if (ai.state === 'off') return [t('home.briefOff'), t('home.briefProfile'), ...(status.settings.aiChats ? [t('next.chats')] : []), ...readers].join(' ');
    if (ai.state === 'needs_model') return t('home.briefModel');
    if (!status.settings.running) return t('home.briefPaused');
    if (elsewhere) return t('home.briefElsewhere', { model: ai.models.other?.model ?? '' });
    if (phase === 'understanding') return t('home.briefNow');
    if (ai.state === 'needs_key' || ai.state === 'first' || ai.state === 'ask' || ai.state === 'web') return t(`auto.ai.${ai.state}`);
    if (ai.summaryAt === null) return t(gone ? 'home.briefGone' : 'home.briefLater');
    if (ai.state === 'waiting') return t('home.briefTomorrow');
    if (ai.lastError) return t('home.briefRetry', { time: dates.exact(ai.summaryAt, 'minutes') });
    return ai.summaryAt > Date.now() + 90_000 ? t('home.briefAt', { time: dates.exact(ai.summaryAt, 'minutes') }) : t('home.briefSoon');
  };
  return (
    <section aria-labelledby={id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm sm:px-5">
      <h2 id={id} className="font-semibold">{t('home.brief')}</h2>
      <p role="status" className="min-w-0 flex-1 basis-56 text-muted-foreground">{words()}</p>
      {ai.state === 'off' && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ ai: true, seen: termsOf(ai.models, status.settings) })}>{t('home.briefOn')}</Button>}
      {(ai.state === 'needs_model' || ai.state === 'web' || elsewhere) && <Button size="sm" variant="outline" onClick={() => settings.open('models', 'ask')}>{t('bubble.setup')}</Button>}
      {ai.state === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
      {!gone && !elsewhere && ai.state === 'ready' && ai.summaryAt === null && phase === 'idle' && status.settings.running && <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => action.mutate({ path: 'run' })}>{t('home.briefTry')}</Button>}
    </section>
  );
}
