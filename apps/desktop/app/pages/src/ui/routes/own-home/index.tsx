import { Disclosure, DisclosureTitle } from '../../components/disclosure';
import {
  ArrowRight,
  MessageSquare,
  Sparkles,
} from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useBlocker } from '@tanstack/react-router';
import { type ReactNode, useId, useRef } from 'react';
import type {
  HomeChat,
  HomeEvent,
  HomePart,
  HomeState,
  HomeTask,
} from '../../../../../src/shared/home';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import { dateLocale } from '../../lib/dates';
import { useMinute } from '../../relative-times';
import { AppLogo } from '../apps/app-logo';
import { Cards, type LayoutGuard } from './cards';
import { useHome, useOpen } from './home-api';
import { agendaFor, dueOf, greetingAt, tasksFor, whenOf } from './when';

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

const row =
  'flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-left text-sm';

/** A row leads somewhere once it has a key. Until then it only shows. */
function Row({
  onOpen,
  children,
}: {
  onOpen?: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <li>
      {onOpen ? (
        <button
          type="button"
          className={cn(row, 'cursor-pointer hover:bg-muted')}
          onClick={onOpen}
        >
          {children}
        </button>
      ) : (
        <div className={row}>{children}</div>
      )}
    </li>
  );
}

function Section({
  icon,
  title,
  note,
  action,
  onAction,
  children,
}: {
  icon: ReactNode;
  title: string;
  note?: string | undefined;
  action?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-2">
      <div data-widget-title="" className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b pb-2">
        <div data-tools="" />
        {icon}
        <h2 id={id} className="text-balance font-semibold text-sm">
          {title}
        </h2>
        {note && (
          <span className="text-muted-foreground text-xs tabular-nums">
            {note}
          </span>
        )}
        {action && (
          <Button
            className="-mr-2 ml-auto" data-view-action=""
            variant="ghost"
            size="sm"
            onClick={onAction}
          >
            {action}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}

function Fold({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Disclosure className="group -mx-2">
      <DisclosureTitle className="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 font-medium text-sm hover:bg-muted">
        {label}
      </DisclosureTitle>
      {children}
    </Disclosure>
  );
}

const Quiet = ({ children }: { children: ReactNode }) => (
  <p className="text-pretty text-muted-foreground text-sm">{children}</p>
);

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

function Agenda({ part, now }: { part: HomePart<HomeEvent>; now: Date }) {
  const { t, language } = useI18n();
  const open = useOpen();
  if (part.status === 'loading') return <LoadingRows />;
  if (part.status === 'denied') return <Quiet>{t('ownHome.denied')}</Quiet>;
  if (part.status !== 'known') return <Quiet>{t('ownHome.notLoaded')}</Quiet>;
  const { rows, total, isOld } = part;
  const { first, more, earlier, current, next } = agendaFor(rows, now);
  const timeOf = (event: HomeEvent) => {
    const when = whenOf(event, now, language);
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

function Tasks({
  part,
  workspace,
  now,
}: {
  part: HomePart<HomeTask>;
  workspace: string;
  now: Date;
}) {
  const { t, language } = useI18n();
  const open = useOpen();
  if (part.status === 'loading') return <LoadingRows />;
  if (part.status === 'elsewhere')
    return <Quiet>{t('ownHome.tasksElsewhere')}</Quiet>;
  if (part.status === 'denied')
    return <Quiet>{t('ownHome.tasksDenied')}</Quiet>;
  if (part.status !== 'known')
    return <Quiet>{t('ownHome.tasksNotLoaded')}</Quiet>;
  const { rows, total, isOld } = part;
  const dueText = (due: string) => {
    const { isLate, day } = dueOf(due, now, language);
    const text = day ?? t('ownHome.dueToday');
    return isLate ? t('ownHome.late', { day: text }) : text;
  };
  const { open: current, overdue } = tasksFor(rows, now);
  const tasks = (items: HomeTask[]) => (
    <ul>
      {items.map(({ key, name, due, board, workspace: home }, index) => {
        const context = [home !== workspace && home, board]
          .filter(Boolean)
          .join(' · ');
        return (
          <Row
            key={key ?? index}
            onOpen={key ? () => open({ what: 'task', key }) : undefined}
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

/** Only the preview groups titles. Mira still opens the full set of chats. */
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
  if (part.status !== 'known' && part.status !== 'loading')
    return <Quiet>{t('ownHome.chatsNotLoaded')}</Quiet>;
  const titles = part.status === 'known' ? recentTitles(part.rows) : [];
  if (part.status === 'known' && titles.length === 0) return null;
  const day = new Intl.DateTimeFormat(dateLocale(language), {
    day: 'numeric',
    month: 'short',
  });
  return (
    <Section
      icon={
        <MessageSquare
          aria-hidden="true"
          className="size-4 text-muted-foreground"
        />
      }
      title={t('ownHome.recent')}
    >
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

/** What Home looks like. Without a state, only the greeting and the way on. */
export function OwnHomeView({
  state,
  now = new Date(),
  guard,
}: {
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
  return (
    <Page className="@container mx-auto max-w-5xl space-y-4 pb-12">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full space-y-1 wrap-anywhere">
          <PageTitle>
            {state?.person ? `${hello}, ${state.person}` : hello}
          </PageTitle>
          <p className="text-pretty text-muted-foreground text-sm" dir="auto">
            {state?.workspace ? `${today} · ${state.workspace}` : today}
          </p>
        </div>
        {state ? (
          <Button size="lg" onClick={() => open({ see: 'mira' })}>
            <Sparkles aria-hidden="true" />
            {t('ownHome.mira')}
          </Button>
        ) : (
          <Button onClick={() => open({ see: 'website' })}>
            {t('ownHome.website')}
          </Button>
        )}
      </header>
      {state && <Cards guard={guard} key={state.layoutSession} session={state.layoutSession}
        calendar={state && (
          <Section
            icon={<AppLogo app="calendar" className="size-5" />}
            title={t('ownHome.today')}
            action={t('ownHome.calendar')}
            onAction={() => open({ see: 'calendar' })}
          >
            <Agenda part={state.agenda} now={now} />
          </Section>
        )}
        tasks={state && (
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
            <Tasks part={state.tasks} workspace={state.workspace} now={now} />
          </Section>
        )}
        recentTitle={state.recent.status === 'loading' ||
          (state.recent.status === 'known' && recentTitles(state.recent.rows).length > 0)}
        recent={<Recent part={state.recent} />}
      />}
      {state && (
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

/** Home of the account, drawn by the app itself. It shows what the app knows at once, and the rest when it comes. */
export function OwnHomePage() {
  useMinute();
  const state = useHome();
  const guard = useRef<LayoutGuard['current']>(null);
  useBlocker({
    shouldBlockFn: async () => {
      const active = guard.current;
      return active ? !(await active.settled()) : false;
    },
    enableBeforeUnload: () => guard.current?.saving() ?? false,
  });
  if (state === undefined) return <Page data-waiting="" />;
  return <OwnHomeView state={state} guard={guard} />;
}
