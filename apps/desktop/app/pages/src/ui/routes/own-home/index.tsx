import {
  ArrowRight,
  Flag,
  MessageSquare,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useBlocker } from '@tanstack/react-router';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { clock, writeTimes } from '../../../../../src/page/dates';
import { textFor } from '../../../../../src/page/text';
import type {
  HomeChat,
  HomeEvent,
  HomeHere,
  HomePart,
  HomeState,
  HomeTask,
} from '../../../../../src/shared/home';
import { TitleActions } from '../../app/title-actions';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { dateLocale } from '../../lib/dates';
import { useMinute } from '../../relative-times';
import { AppLogo } from '../apps/app-logo';
import { Cards, type LayoutGuard } from './cards';
import { AddTask, type Draft, useDraft } from './add-task';
import { useAgain, useHome, useOpen } from './home-api';
import { NoteLine } from './note-line';
import { HomeSearch } from './search';
import { Failed, Fold, Quiet, Row, Section } from './section';
import { useTick } from './tick';
import { agendaFor, dueOf, greetingAt, tasksFor, whenOf } from './when';

const NOT_YET_MS = 1_500;
/** Written out, because only names that stand here come into the styles. */
const COLOURS: Record<string, string> = {
  red: 'bg-dynamic-red',
  blue: 'bg-dynamic-blue',
  green: 'bg-dynamic-green',
  yellow: 'bg-dynamic-yellow',
  orange: 'bg-dynamic-orange',
  purple: 'bg-dynamic-purple',
  pink: 'bg-dynamic-pink',
  indigo: 'bg-dynamic-indigo',
  cyan: 'bg-dynamic-cyan',
  gray: 'bg-dynamic-gray',
};

/** Four two-line day rows or three chat rows, scaled with the text. */
function LoadingRows({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const widths = compact
    ? ['w-2/5', 'w-1/3', 'w-1/2']
    : ['w-2/3', 'w-1/2', 'w-3/4', 'w-3/5'];
  return (
    <div role="status">
      <span className="sr-only">{t('ownHome.loading')}</span>
      <div aria-hidden="true" className={compact ? 'space-y-2' : undefined}>
        {widths.map((width) => (
          <div
            key={width}
            className={cn(
              'flex flex-col justify-center gap-2',
              compact ? 'h-5' : 'h-13'
            )}
          >
            <Skeleton className={cn('h-3', width)} />
            {!compact && <Skeleton className="h-2 w-1/4" />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Agenda({
  part,
  now,
  isHere,
}: {
  part: HomePart<HomeEvent>;
  now: Date;
  isHere: boolean;
}) {
  const { t, language } = useI18n();
  const open = useOpen();
  if (part.status === 'loading') return <LoadingRows />;
  if (part.status === 'denied') return <Quiet>{t('ownHome.denied')}</Quiet>;
  if (part.status !== 'known') return <Failed>{t('ownHome.notLoaded')}</Failed>;
  const { rows, total, isOld } = part;
  const { first, more, earlier, current, next } = agendaFor(rows, now);
  const timeOf = (event: HomeEvent) => {
    const when = whenOf(event, now, language, isHere ? clock : undefined);
    if ('all' in when) return t('ownHome.allDay');
    if ('until' in when) return t('ownHome.until', { time: when.until });
    return `${when.from} – ${when.to}`;
  };
  const events = (items: HomeEvent[]) => (
    <ul>
      {items.map((event, index) => {
        const { key } = event;
        const active = current.includes(event);
        return (
          <Row
            key={key ?? index}
            onOpen={key ? () => open({ what: 'event', key }) : undefined}
          >
            <span
              className={cn(
                'h-8 w-1 shrink-0 rounded-full',
                COLOURS[event.colour] ?? COLOURS.blue
              )}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              <span className="block wrap-anywhere" dir="auto">
                {event.title || t('ownHome.untitled')}
              </span>
              <span className="flex flex-wrap gap-x-2 text-muted-foreground text-xs tabular-nums">
                {(active || event === next) && (
                  <span className="font-medium text-foreground">
                    {t(active ? 'ownHome.now' : 'ownHome.next')}
                  </span>
                )}
                {timeOf(event)}
              </span>
            </span>
          </Row>
        );
      })}
    </ul>
  );
  return (
    <>
      {total === 0 && <Quiet>{t('ownHome.free')}</Quiet>}
      {first.length > 0 && <div className="-mx-2">{events(first)}</div>}
      {more.length > 0 && (
        <Fold label={t('ownHome.later', { n: more.length })}>
          {events(more)}
        </Fold>
      )}
      {earlier.length > 0 && (
        <Fold label={t('ownHome.earlier', { n: earlier.length })}>
          {events(earlier)}
        </Fold>
      )}
      {total > rows.length && (
        <Quiet>{t('ownHome.more', { n: total - rows.length })}</Quiet>
      )}
      {isOld && <Quiet>{t('ownHome.old')}</Quiet>}
    </>
  );
}

/** What only some tasks of this Mac have: how urgent it is, and its parts. */
function Facts({ task }: { task: HomeTask }) {
  const { t, language } = useI18n();
  const words = textFor(language);
  const { priority, partOf, subtasks } = task;
  const urgency = (['critical', 'high', 'low'] as const).find(
    (one) => one === priority
  );
  if (!urgency && !partOf && !subtasks) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-3 text-muted-foreground text-xs">
      {urgency && (
        <span
          className={cn(
            'inline-flex items-center gap-1',
            urgency === 'critical' && 'text-dynamic-red'
          )}
        >
          <Flag aria-hidden="true" className="size-3" />
          {words[urgency]}
        </span>
      )}
      {partOf && (
        <span className="wrap-anywhere" dir="auto">
          {t('ownHome.partOf', { name: partOf })}
        </span>
      )}
      {subtasks && <span>{t('ownHome.subtasks', subtasks)}</span>}
    </span>
  );
}

function Tasks({
  part,
  workspace,
  now,
  here,
  session,
}: {
  here: HomeHere | undefined;
  session: string;
  part: HomePart<HomeTask>;
  workspace: string;
  now: Date;
}) {
  const { t, language } = useI18n();
  const open = useOpen();
  const { busy, tick, question } = useTick(here, session);
  if (part.status === 'loading') return <LoadingRows />;
  if (part.status === 'elsewhere')
    return <Quiet>{t('ownHome.tasksElsewhere')}</Quiet>;
  if (part.status === 'denied')
    return <Quiet>{t('ownHome.tasksDenied')}</Quiet>;
  if (part.status !== 'known')
    return <Failed>{t('ownHome.tasksNotLoaded')}</Failed>;
  const { rows, total, isOld } = part;
  const dueText = (due: string) => {
    const { isLate, day } = dueOf(due, now, language);
    const text = day ?? t('ownHome.dueToday');
    return isLate ? t('ownHome.late', { day: text }) : text;
  };
  const { open: current, overdue } = tasksFor(rows, now);
  const tasks = (items: HomeTask[]) => (
    <ul>
      {items.map((task, index) => {
        const { key, name, due, board, workspace: home } = task;
        const context = [home !== workspace && home, board]
          .filter(Boolean)
          .join(' · ');
        return (
          <Row
            key={key ?? index}
            onOpen={key ? () => open({ what: 'task', key }) : undefined}
            before={
              here &&
              key &&
              task.canTick && (
                <Checkbox
                  aria-label={`${textFor(language).done}: ${name}`}
                  checked={busy.has(key)}
                  disabled={busy.has(key)}
                  onCheckedChange={() => tick({ ...task, key })}
                />
              )
            }
          >
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block" dir="auto">
                {name || t('ownHome.untitled')}
              </span>
              {context && (
                <span
                  className="block text-muted-foreground text-xs"
                  dir="auto"
                >
                  {context}
                </span>
              )}
              <Facts task={task} />
            </span>
            {due && (
              <span className="max-w-1/2 text-right text-muted-foreground text-xs tabular-nums">
                {dueText(due)}
              </span>
            )}
          </Row>
        );
      })}
    </ul>
  );
  return (
    <>
      {question}
      {total === 0 && <Quiet>{t('ownHome.noTasks')}</Quiet>}
      {overdue.length > 0 && (
        <Fold
          label={
            <span className="text-dynamic-red">
              {t(
                total > rows.length ? 'ownHome.overdueHere' : 'ownHome.overdue',
                { n: overdue.length }
              )}
            </span>
          }
        >
          {tasks(overdue)}
        </Fold>
      )}
      {current.length > 0 && <div className="-mx-2">{tasks(current)}</div>}
      {total > rows.length && (
        <Quiet>{t('ownHome.moreTasks', { n: total - rows.length })}</Quiet>
      )}
      {isOld && <Quiet>{t('ownHome.old')}</Quiet>}
    </>
  );
}

/** Only the preview groups titles. The website's Home has the full set of chats. */
function recentTitles(rows: HomeChat[]) {
  const newest = [...rows].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const seen = new Set<string>();
  const titles: { title: string; at: string }[] = [];
  for (const chat of newest) {
    const title = chat.title?.trim();
    if (!title) continue;
    const key = title.normalize();
    if (seen.has(key)) continue;
    seen.add(key);
    titles.push({ title, at: chat.at });
    if (titles.length === 3) break;
  }
  return titles;
}

function Recent({ part }: { part: HomePart<HomeChat> }) {
  const { t, language } = useI18n();
  const icon = (
    <MessageSquare
      aria-hidden="true"
      className="size-4 text-muted-foreground"
    />
  );
  // The title stays, whatever became of the chats below it.
  if (part.status !== 'known' && part.status !== 'loading')
    return (
      <Section icon={icon} title={t('ownHome.recent')}>
        {part.status === 'elsewhere' ? (
          // On this Mac: chats belong to an account, and nothing of one comes here.
          <Quiet>{t('ownHome.chatsElsewhere')}</Quiet>
        ) : part.status === 'denied' ? (
          <Quiet>{t('ownHome.chatsNotLoaded')}</Quiet>
        ) : (
          <Failed>{t('ownHome.chatsNotLoaded')}</Failed>
        )}
      </Section>
    );
  const titles = part.status === 'known' ? recentTitles(part.rows) : [];
  if (part.status === 'known' && titles.length === 0) return null;
  const day = new Intl.DateTimeFormat(dateLocale(language), {
    day: 'numeric',
    month: 'short',
  });
  return (
    <Section icon={icon} title={t('ownHome.recent')}>
      {part.status === 'loading' ? (
        <LoadingRows compact />
      ) : (
        <ul className="space-y-2 text-sm">
          {titles.map(({ title, at }) => (
            <li key={title} className="flex flex-wrap items-baseline gap-x-4">
              <span className="min-w-0 wrap-anywhere" dir="auto">
                {title}
              </span>
              <time
                className="ml-auto text-muted-foreground text-xs tabular-nums"
                dateTime={at}
              >
                {day.format(new Date(at))}
              </time>
            </li>
          ))}
        </ul>
      )}
      {part.status === 'known' && part.isOld && (
        <Quiet>{t('ownHome.old')}</Quiet>
      )}
    </Section>
  );
}

/** Nothing came. It says so, and still leads to whatever else there is. */
function NoHome() {
  const { t } = useI18n();
  const open = useOpen();
  const again = useAgain();
  const [isLate, setLate] = useState(false);
  // Right after the start or a sign-in it may only take a moment.
  useEffect(() => {
    const timer = setTimeout(setLate, NOT_YET_MS, true);
    return () => clearTimeout(timer);
  }, []);
  if (!isLate) return null;
  return (
    <div role="alert" className="space-y-3 rounded-xl border bg-card p-4">
      <p className="text-pretty text-sm">{t('ownHome.didNotLoad')}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void again()}>{t('ownHome.again')}</Button>
        <Button variant="outline" onClick={() => open({ see: 'tasks' })}>
          {t('ownHome.openTasks')}
        </Button>
        <Button variant="outline" onClick={() => open({ see: 'calendar' })}>
          {t('ownHome.calendar')}
        </Button>
      </div>
    </div>
  );
}

const NO_DRAFT: Draft = {
  ...{ fields: { name: '', due: '', priority: '', list: '' }, problem: null },
  ...{ isBusy: false, field: { current: null }, isOpen: () => false },
  add: async () => true,
  change() {},
  discard() {},
};

/** What Home looks like. Without a state, only the greeting and the way on. */
export function OwnHomeView({
  state,
  now = new Date(),
  guard,
  draft = NO_DRAFT,
}: {
  draft?: Draft;
  guard?: LayoutGuard;
  state: HomeState | null;
  now?: Date;
}) {
  const { t, language } = useI18n();
  const open = useOpen();
  const today = new Intl.DateTimeFormat(dateLocale(language), {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(now);
  const hello = t(greetingAt(now));
  const here = state?.here;
  const session = state?.layoutSession ?? '';
  // Every time that is written below follows this, so it comes first.
  writeTimes(here?.choices['calendar.hours'] ?? '24', language);
  const from = here ? t('ownHome.here') : state?.workspace;
  return (
    <Page className="@container mx-auto max-w-5xl space-y-4 pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full space-y-1 wrap-anywhere">
          <PageTitle>
            {state?.person ? `${hello}, ${state.person}` : hello}
          </PageTitle>
          <p className="text-pretty text-muted-foreground text-sm" dir="auto">
            {from ? `${today} · ${from}` : today}
          </p>
        </div>
        {here && !here.hasChat ? null : state ? (
          <TitleActions>
            <Button
              variant="ghost"
              size="sm"
              className="order-2"
              aria-label={t('ownHome.mira')}
              onClick={() => open({ see: 'mira' })}
            >
              <AppLogo app="lumen" className="size-4" />
              Mira
            </Button>
          </TitleActions>
        ) : (
          <Button onClick={() => open({ see: 'website' })}>
            {t('ownHome.website')}
          </Button>
        )}
      </header>
      {!state && <NoHome />}
      {here?.note && <NoteLine note={here.note} session={session} now={now} />}
      {state && (
        <HomeSearch
          key={session}
          {...{ state, session, now }}
          isBehind={draft.problem !== null}
        >
          <Cards
            key={session}
            {...{ state, guard, session, draft }}
            addTask={<AddTask here={here} draft={draft} />}
            calendar={
              <Section
                icon={<AppLogo app="calendar" className="size-5" />}
                title={t('ownHome.today')}
                action={t('ownHome.calendar')}
                onAction={() => open({ see: 'calendar' })}
              >
                <Agenda part={state.agenda} now={now} isHere={!!here} />
              </Section>
            }
            tasks={(addTask) => (
              <Section
                icon={<AppLogo app="tasks" className="size-5" />}
                title={t('ownHome.tasks')}
                note={
                  state.tasks.status === 'known' && state.tasks.total > 0
                    ? t('ownHome.openCount', { n: state.tasks.total })
                    : undefined
                }
                action={t('ownHome.openTasks')}
                onAction={() => open({ see: 'tasks' })}
              >
                {addTask}
                <Tasks
                  part={state.tasks}
                  workspace={state.workspace}
                  {...{ here, session, now }}
                />
              </Section>
            )}
            recentTitle={
              state.recent.status !== 'known' ||
              recentTitles(state.recent.rows).length > 0
            }
            recent={<Recent part={state.recent} />}
          />
        </HomeSearch>
      )}
      {state && (!here || here.signedIn) && (
        <footer className="text-center">
          <Button variant="ghost" onClick={() => open({ see: 'website' })}>
            {t('ownHome.website')}
            <ArrowRight aria-hidden="true" />
          </Button>
        </footer>
      )}
    </Page>
  );
}

/** Home of this Mac and of an account, drawn by the app itself. It shows what the app knows at once, and the rest when it comes. */
export function OwnHomePage() {
  const minute = useMinute();
  const state = useHome();
  const draft = useDraft(state);
  const again = useAgain();
  const isHere = !!state?.here;
  const latest = useRef({ again, add: draft.add, minute });
  useLayoutEffect(() => {
    Object.assign(latest.current, { again, add: draft.add });
  });
  // What is on this Mac costs nothing to read, and a task may be late by now.
  useEffect(() => {
    if (latest.current.minute === minute) return;
    latest.current.minute = minute;
    if (isHere && !document.hidden) void latest.current.again();
  }, [minute, isHere]);
  const guard = useRef<LayoutGuard['current']>(null);
  useBlocker({
    shouldBlockFn: async () => {
      const active = guard.current;
      if (active && !(await active.settled())) return true;
      return !(await latest.current.add());
    },
    enableBeforeUnload: () => guard.current?.saving() ?? false,
  });
  if (state === undefined) return <Page data-waiting="" />;
  return <OwnHomeView state={state} guard={guard} draft={draft} />;
}
