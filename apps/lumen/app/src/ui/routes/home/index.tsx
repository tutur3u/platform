import { CodeQuestions } from '../../components/code-questions';
import { DateText } from '../../components/date-text';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { ErrorState } from '../../components/error-state';
import { GettingStartedChecklist } from '../../components/guide-view';
import { NextSteps } from '../../components/next-steps';
import { Page } from '../../components/page';
import { Panel } from '../../components/panel';
import { RecordLink } from '../../components/record-link';
import { setupQuery } from '../../guide-api';
import { useI18n } from '../../i18n';
import { overviewQuery } from '../../mind-api';
import { ImportResultCard } from '../explorer/import-result';
import { StatusPill } from '../explorer/status';
import { BigPicture } from './brief';
import { ChatRoom } from './chat-room';
import { Numbers, overdueList } from './numbers';
import { QuestionBox } from './question-box';
import { HomeQuestions } from './questions';
import { StartView } from './start';
import { settles } from '../../lib/list-motion';

export function HomeView({ start }: { start?: true | 'examples' }) {
  const { t } = useI18n();
  const overview = useQuery(overviewQuery);
  // The first steps stand above everything else, so the page waits for both answers and does not move down later.
  const setup = useQuery(setupQuery);
  if (overview.isLoadingError) return <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />;
  const data = overview.data;
  if (!data || setup.isPending) return (
    <Page role="status" aria-label={t('app.loading')} className="space-y-4">
      <Skeleton className="h-10 w-72" /><Skeleton className="h-52 w-full" /><Skeleton className="h-72 w-full" />
    </Page>
  );
  if (start || data.start) return <StartView key={String(start)} again={!data.start} examples={start === 'examples'} />;
  const hour = new Date().getHours();
  const hello = t(hour < 12 ? 'home.morning' : hour < 18 ? 'home.afternoon' : 'home.evening');
  const empty = data.totals.records === 0;
  // Late work that is not among the steps: more than fits, or put aside.
  const late = data.numbers.overdue - data.steps.filter(({ kind }) => kind === 'overdue').length;
  return (
    <Page className="space-y-4 pb-24 md:pb-24">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-semibold text-2xl tracking-tight">{data.profile.name ? t('home.greet', { hello, name: data.profile.name }) : hello}</h1>
        <StatusPill />
      </header>
      <CodeQuestions />
      <ImportResultCard />
      <QuestionBox />
      {!empty && <HomeQuestions />}
      <GettingStartedChecklist compact />
      {!empty && <Numbers numbers={data.numbers} />}
      {/* Every block takes the whole width and its lines share it, so no column can end before another. */}
      {(data.brief || !empty) && <BigPicture brief={data.brief} />}
      {(!empty || data.steps.length > 0) && <Panel title={t('home.steps')} action={late > 0 && <Button asChild size="sm" variant="ghost">
        <Link to="/explorer" {...overdueList(data.numbers)}>{t(data.numbers.overdue === 1 ? 'home.oneOverdue' : 'home.allOverdue', { n: data.numbers.overdue })}</Link></Button>}><NextSteps steps={data.steps} /></Panel>}
      {data.recent.length > 0 && <Panel title={t('home.changed')} action={<Button asChild size="sm" variant="ghost"><Link to="/explorer">{t('mind.seeAll')}</Link></Button>}>
        <ul ref={settles} className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,max(25rem,30%)),1fr))] gap-x-8 gap-y-2.5 text-sm">{data.recent.map((record) => <li key={record.id} className="flex min-w-0 items-center justify-between gap-3">
          <RecordLink record={record} /><DateText value={record.updatedAt} className="shrink-0 text-muted-foreground text-xs" /></li>)}</ul>
      </Panel>}
      {data.themes.length > 0 && <Panel title={t('home.themes')}>
        <ul className="flex flex-wrap gap-2">{data.themes.slice(0, 8).map(({ label }) => <li key={label} className="max-w-full">
          <Button asChild size="sm" variant="outline" className="max-w-full"><Link to="/explorer" search={{ q: label }}><span className="truncate">{label}</span></Link></Button></li>)}</ul>
      </Panel>}
      <ChatRoom />
    </Page>
  );
}
