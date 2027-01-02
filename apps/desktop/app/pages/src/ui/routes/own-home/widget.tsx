import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ListedEvent, ListedTask } from '../../../../../src/page/api';
import { dayOf, isoDate } from '../../../../../src/page/dates';
import { h } from '../../../../../src/page/dom';
import { textFor } from '../../../../../src/page/text';
import {
  type Asks,
  type Frame,
  type Part,
  type Shown,
  Widgets,
} from '../../../../../src/page/widgets';
import { USUAL_LOCAL } from '../../../../../src/shared/choices/calls';
import {
  HOME_MORE,
  type HomeEvent,
  type HomeMore,
  type HomePart,
  type HomeState,
} from '../../../../../src/shared/home';
import {
  type Card,
  type LocalCard,
  localWidgets,
} from '../../../../../src/shared/home-layout';
import { useI18n } from '../../i18n';
import type { MessageKey } from '../../i18n/en';
import { useMinute } from '../../relative-times';
import { call, onChange } from '../../this-mac';
import { AppLogo } from '../apps/app-logo';
import { useOpen } from './home-api';
import { Failed, Quiet, Section } from './section';

/** What a drawing needs from the page around it. React draws the rest. */
class ReactFrame implements Frame {
  readonly words = h('p', { class: 'chart-words' });
  readonly parts: Part[];
  #shown: Shown = 'nothing';
  readonly #listeners = new Set<() => void>();

  constructor(content: (words: HTMLElement) => Part[]) {
    this.parts = content(this.words);
  }

  show(shown: Shown): void {
    if (shown === this.#shown) return;
    this.#shown = shown;
    for (const run of this.#listeners) run();
  }

  readonly now = (): Shown => this.#shown;
  readonly listen = (run: () => void): (() => void) => {
    this.#listeners.add(run);
    return () => this.#listeners.delete(run);
  };
}

export type Drawings = Pick<Widgets<ReactFrame>, 'tile' | 'refresh'>;

/** What an account has to send beyond the rest, so that this can be drawn. */
export const moreFor: Partial<Record<LocalCard, readonly HomeMore[]>> = {
  'tasks-today': ['finished', 'open'],
  'tasks-week': ['finished'],
  'tasks-map': ['finished'],
  'week-ahead': ['week'],
};

/** A task of an account, of which only one time is known here. */
const timed = (times: Partial<Pick<ListedTask, 'end' | 'completed'>>) =>
  ({ end: null, completed: null, ...times }) as ListedTask;

/** What the drawings may read of an account. Null: it isn't there. */
export function ofAccount(
  state: HomeState,
  name: 'tasks' | 'events',
  show: unknown,
  now = new Date()
): ListedEvent[] | ListedTask[] | null {
  const { agenda, week, finished, dues } = state;
  if (name === 'events') {
    const later = week?.status === 'known' ? week.rows : [];
    if (agenda.status !== 'known')
      return week?.status === 'known' ? later.map(listed) : null;
    // Today is asked for more often than the week, so it comes from there.
    const next = dayOf(now, 1).getTime();
    const after = later.filter(({ start }) => Date.parse(start) >= next);
    return [...agenda.rows, ...after].map(listed);
  }
  if (show === 'open')
    return dues?.map((due) => timed({ end: Date.parse(due) })) ?? null;
  if (show !== 'done' || finished?.status !== 'known') return null;
  return finished.rows.map(({ at }) => timed({ completed: Date.parse(at) }));
}

/** Why an account has nothing to draw here, or null if it has. */
export function whyNothing(
  state: HomeState,
  id: LocalCard
): MessageKey | 'many' | null {
  if (state.here) return null;
  const say = (
    part: HomePart<unknown> | undefined,
    denied: MessageKey,
    failed: MessageKey
  ): MessageKey | 'many' | null => {
    if (!part || part.status === 'loading') return 'ownHome.loading';
    if (part.status === 'denied') return denied;
    // More than the account sends at once.
    if (part.status === 'elsewhere') return 'many';
    if (part.status !== 'known') return failed;
    return part.total > part.rows.length ? 'many' : null;
  };
  if (id === 'day-line' || id === 'week-ahead') {
    const part = id === 'day-line' ? state.agenda : state.week;
    const why = say(part, 'ownHome.denied', 'ownHome.eventsNotLoaded');
    if (id === 'week-ahead') return why;
    // Fewer rows than there are would leave gaps that look free.
    if (why === 'many') return 'ownHome.widgetPart';
    return why === 'ownHome.eventsNotLoaded' ? 'ownHome.notLoaded' : why;
  }
  const denied = 'ownHome.tasksDenied';
  const failed = 'ownHome.tasksNotLoaded';
  if (id === 'tasks-today' && state.tasks.status !== 'known')
    return say(state.tasks, denied, failed);
  // Fewer due tasks than there are would look like all of them.
  if (id === 'tasks-today' && state.isPart) {
    if (state.others === 'loading') return 'ownHome.loading';
    return state.others === 'failed' ? failed : 'many';
  }
  return say(state.finished, denied, failed);
}
const FAILED: readonly unknown[] = [
  ...['ownHome.notLoaded', 'ownHome.eventsNotLoaded'],
  'ownHome.tasksNotLoaded',
];

/** An event of an account, as the drawings read those of this Mac. */
export function listed(event: HomeEvent, index: number): ListedEvent {
  const [from, to] = [new Date(event.start), new Date(event.end)];
  const isWhole =
    from.getTime() === dayOf(from).getTime() &&
    to.getTime() === dayOf(to).getTime() &&
    to > from;
  return {
    id: event.key ?? `${index}`,
    title: event.title,
    colour: event.colour.toUpperCase(),
    location: '',
    first: isWhole ? isoDate(from) : null,
    last: isWhole ? isoDate(dayOf(to, -1)) : null,
    start: isWhole ? null : from.getTime(),
    end: isWhole ? null : to.getTime(),
  } as ListedEvent;
}

/** What these widgets need of an account beyond the rest. */
export function neededBy(ids: readonly LocalCard[]): HomeMore[] {
  const more = new Set(ids.flatMap((id) => moreFor[id] ?? []));
  return HOME_MORE.filter((what) => more.has(what));
}
/** Home doesn't know of it yet, so the question was lost or is on its way. */
export const isUnasked = (state: HomeState, needed: readonly HomeMore[]) =>
  needed.some((what) => what !== 'open' && !state[what]);

/** One set of drawings for each visit. They keep their shapes, so they can move. */
export function useDrawings(
  state: HomeState,
  shown: readonly Card[]
): Drawings | null {
  const { language } = useI18n();
  const minute = useMinute();
  const [drawings, set] = useState<Widgets<ReactFrame> | null>(null);
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  });
  const { layoutSession: session } = state;
  const isHere = !!state.here;
  useEffect(() => {
    const ask: Asks = async (name, value) => {
      if (isHere) return call(`home.${name}`, { session, ...value });
      const show = 'show' in value ? value.show : undefined;
      const rows = ofAccount(latest.current, name, show);
      return rows ? { ok: true, value: rows } : { ok: false };
    };
    const choices = () => latest.current.here?.choices ?? USUAL_LOCAL;
    const page = {
      ...{ t: textFor(language), language, choices },
      now: () => new Date(),
    };
    set(
      new Widgets(page, (_id, _title, content) => new ReactFrame(content), ask)
    );
    return () => set(null);
  }, [session, isHere, language]);
  const names = shown
    .filter((id) => localWidgets.some((one) => one === id))
    .sort()
    .join();
  // An account sends what only these need while one of them is there. A question
  // that was lost is asked again in the next minute.
  const needed = neededBy(names.split(',') as LocalCard[]);
  const what = needed.join();
  const retry = isUnasked(state, needed) ? minute : null;
  useEffect(() => {
    if (!isHere) void call('home.want', { session, what });
  }, [isHere, what, session, retry]);
  const { agenda, tasks, finished, week, dues } = state;
  useEffect(() => {
    if (!drawings || !names) return;
    const ids = new Set(names.split(',') as Card[]);
    const refresh = () => void drawings.refresh(ids);
    refresh();
    const stop = onChange(refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [drawings, names, minute, agenda, tasks, finished, week, dues]);
  return drawings;
}

const about = {
  'tasks-today': ['widgetToday', 'nothingDue', 'tasks'],
  'tasks-week': ['widgetFinished', 'nothingFinished', 'tasks'],
  'tasks-map': ['widgetMap', 'nothingFinished', 'tasks'],
  'day-line': ['widgetDay', 'nothingToday', 'calendar'],
  'week-ahead': ['widgetAhead', 'nothingAhead', 'calendar'],
} as const satisfies Record<LocalCard, readonly [string, string, string]>;

export const titleOf = (id: LocalCard, language: 'en' | 'vi'): string =>
  textFor(language)[about[id][0]];

const nothing = () => () => {};
const asleep = (): Shown => 'nothing';

/** A place for a drawing. Each time it comes, the drawing comes with it. */
function Drawing({ frame }: { frame: ReactFrame }) {
  const place = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    place.current?.replaceChildren(...frame.parts);
  }, [frame]);
  return <div ref={place} className="chart-body" />;
}

/** The same frame around a drawing of this Mac and of an account. */
export function DrawnWidget({
  id,
  state,
  drawings,
}: {
  id: LocalCard;
  state: HomeState;
  drawings: Drawings | null;
}) {
  const { t, language } = useI18n();
  const open = useOpen();
  const words = textFor(language);
  const [, emptyText, see] = about[id];
  const frame = drawings?.tile(id) ?? null;
  const shown = useSyncExternalStore(
    frame?.listen ?? nothing,
    frame?.now ?? asleep,
    asleep
  );
  const reason = whyNothing(state, id);
  return (
    <Section
      icon={<AppLogo app={see} className="size-5" />}
      title={titleOf(id, language)}
      action={see === 'tasks' ? words.goTasks : words.goCalendar}
      onAction={() => open({ see })}
    >
      {reason && reason !== 'many' && FAILED.includes(reason) ? (
        <Failed>{t(reason)}</Failed>
      ) : reason ? (
        <Quiet>{reason === 'many' ? words.widgetMany : t(reason)}</Quiet>
      ) : shown === 'chart' && frame ? (
        // Its own key: React never looks into what the drawing puts here.
        <Drawing key="chart" frame={frame} />
      ) : shown === 'failed' ? (
        <Failed onAgain={() => void drawings?.refresh(new Set([id]))}>
          {words.widgetFailed}
        </Failed>
      ) : shown === 'nothing' ? null : (
        <Quiet>{shown === 'empty' ? words[emptyText] : words.widgetMany}</Quiet>
      )}
    </Section>
  );
}
