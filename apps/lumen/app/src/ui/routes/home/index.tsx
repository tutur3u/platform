import { plainLines } from '../../../domain/plain-text';
import { DateText, useDates } from '../../components/date-text';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Sparkles } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { useLayoutEffect, useRef } from 'react';
import type { Overview } from '../../../mind/types';
import { openBubble, watchQuestionBox } from '../../bubble';
import { ErrorState } from '../../components/error-state';
import { GettingStartedChecklist } from '../../components/guide-view';
import { AllowKeyButton } from '../../components/key-access';
import { NextSteps } from '../../components/next-steps';
import { Page } from '../../components/page';
import { Panel } from '../../components/panel';
import { RecordLink } from '../../components/record-link';
import { useI18n } from '../../i18n';
import { mindStatusQuery, overviewQuery, useMindSettings } from '../../mind-api';
import { useSettingsNavigation } from '../../settings-navigation';
import { StatusPill } from '../explorer/status';
import { Numbers } from './numbers';
import { StartView } from './start';

export function HomeView({ start }: { start?: true | 'examples' }) {
  const { t, collectionName } = useI18n();
  const overview = useQuery(overviewQuery);
  if (overview.isLoadingError) return <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />;
  const data = overview.data;
  if (!data) return (
    <Page role="status" aria-label={t('app.loading')} className="space-y-4">
      <Skeleton className="h-10 w-72" /><Skeleton className="h-52 w-full" /><Skeleton className="h-72 w-full" />
    </Page>
  );
  if (start || data.start) return <StartView key={String(start)} again={!data.start} examples={start === 'examples'} />;
  const hour = new Date().getHours();
  const hello = t(hour < 12 ? 'home.morning' : hour < 18 ? 'home.afternoon' : 'home.evening');
  const empty = data.totals.records === 0;
  return (
    <Page className="space-y-4 pb-24 md:pb-24">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-2xl tracking-tight">{data.profile.name ? t('home.greet', { hello, name: data.profile.name }) : hello}</h1>
        <StatusPill />
      </header>
      <QuestionBox />
      <GettingStartedChecklist compact />
      {!empty && <Numbers numbers={data.numbers} />}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {(!empty || data.steps.length > 0) && <Panel title={t('home.steps')}><NextSteps steps={data.steps.slice(0, 10)} /></Panel>}
        <div className="grid min-w-0 gap-4">
          {(!empty || data.brief) && <BriefPanel brief={data.brief} />}
          {data.recent.length > 0 && <Panel title={t('home.changed')} action={<Button asChild size="sm" variant="ghost"><Link to="/explorer">{t('mind.seeAll')}</Link></Button>}>
            <ul className="space-y-2.5 text-sm">{data.recent.map((record) => <li key={record.id} className="flex items-center justify-between gap-3">
              <RecordLink record={record} /><DateText value={record.updatedAt} className="shrink-0 text-muted-foreground text-xs" /></li>)}</ul>
          </Panel>}
          {data.themes.length > 0 && <Panel title={t('home.themes')}>
            <ul className="flex flex-wrap gap-2">{data.themes.slice(0, 8).map(({ label }) => <li key={label} className="max-w-full">
              <Button asChild size="sm" variant="outline" className="max-w-full"><Link to="/explorer" search={{ q: label }}><span className="truncate">{label}</span></Link></Button></li>)}</ul>
          </Panel>}
        </div>
      </div>
    </Page>
  );
}

/** Opens the chat window. The round button does the same, so it stays away while this is in view. */
export function QuestionBox() {
  const { t } = useI18n();
  const box = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => watchQuestionBox(box.current!), []);
  return (
    <button ref={box} type="button" onClick={() => openBubble()}
      className="flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3.5 text-left text-muted-foreground transition-colors hover:border-ring focus-visible:ring-2 focus-visible:ring-ring">
      <Sparkles aria-hidden="true" className="size-4" />{t('bubble.placeholder')}
    </button>
  );
}

function BriefPanel({ brief }: { brief: Overview['brief'] }) {
  const { t } = useI18n();
  const dates = useDates();
  const status = useQuery(mindStatusQuery);
  const save = useMindSettings();
  const settings = useSettingsNavigation();
  const ai = status.data?.ai;
  return (
    <Panel title={t('home.brief')}>
      {brief ? (
        <div className="space-y-4 text-sm">
          <p className="whitespace-pre-line text-base leading-relaxed">{plainLines(brief.text).join('\n')}</p>
          {brief.questions.length > 0 && <div className="space-y-2">
            <h3 className="font-medium">{t('home.questions')}</h3>
            <ul className="space-y-1.5">{brief.questions.map((question) => <li key={question}>
              <button type="button" className="text-left text-muted-foreground hover:text-foreground hover:underline" onClick={() => openBubble(`${question}\n`)}>{question}</button></li>)}</ul>
          </div>}
          <p className="text-muted-foreground text-xs">{t('home.briefBy', { model: brief.model, date: dates.full(brief.ts) })}</p>
        </div>
      ) : (
        <div className="space-y-3 text-sm">
          <p className="text-muted-foreground">{t(!ai || ai.state === 'off' ? 'home.briefOff' : ai.state === 'needs_model' ? 'home.briefModel' : ai.state === 'needs_key' ? 'auto.ai.needs_key' : 'home.briefWait')}</p>
          {ai?.state === 'off' && <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate({ ai: true })}>{t('home.briefOn')}</Button>}
          {ai?.state === 'needs_model' && <Button size="sm" variant="outline" onClick={() => settings.open('models', 'ask')}>{t('bubble.setup')}</Button>}
          {ai?.state === 'needs_key' && ai.provider && <AllowKeyButton provider={ai.provider} />}
        </div>
      )}
    </Panel>
  );
}
