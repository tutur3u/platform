import type { Card, LocalCard } from '../shared/home-layout.ts';
import { isWhole, planOf } from './agenda.ts';
import type { ListedEvent, ListedTask, Page } from './api.ts';
import { bars, dayLine, ring, weeksMap } from './charts.ts';
import {
  type Day,
  daysOfWeeks,
  eventsOn,
  finishedOn,
  isCut,
  sumOf,
  todayOf,
} from './counted.ts';
import { clock, dayNames, dayOf, isoDate, shortDate } from './dates.ts';
import { button, h } from './dom.ts';
import { hueOf } from './hue.ts';

const WEEK = 7;
const WEEKS = 12;

export type Part = HTMLElement | SVGElement;
export type Shown = 'nothing' | 'chart' | 'empty' | 'many' | 'failed';
/** What stands around a drawing. Each page has a frame of its own. */
export type Frame = {
  readonly words: HTMLElement;
  show(shown: Shown): void;
};
export type MakeFrame<One extends Frame> = (
  id: LocalCard,
  title: string,
  content: (words: HTMLElement) => Part[],
  empty: string,
  screen: 'tasks' | 'calendar'
) => One;
/** Asks the app for tasks or events. */
export type Asks = (
  name: 'tasks' | 'events',
  value: object
) => Promise<{ ok: true; value: unknown } | { ok: false }>;

/** One widget with its heading, its drawing and the words for it. */
export class Tile implements Frame {
  readonly root: HTMLElement;
  readonly words = h('p', { class: 'chart-words' });
  readonly #body = h('div', { class: 'chart-body' });
  readonly #parts: Record<Shown, Part[]>;
  #shown: Shown = 'nothing';

  constructor(
    { t, go }: Pick<Page, 't' | 'go'>,
    id: LocalCard,
    title: string,
    content: (words: HTMLElement) => Part[],
    empty: string,
    screen: 'tasks' | 'calendar'
  ) {
    this.root = h(
      'section',
      { 'data-widget': id, 'aria-label': title },
      h(
        'div',
        { class: 'head', 'data-widget-title': true },
        h('div', { 'data-tools': true }),
        h('h2', null, title)
      ),
      this.#body
    );
    this.#parts = {
      nothing: [],
      chart: content(this.words),
      empty: [
        h('p', { class: 'quiet' }, empty),
        button(screen === 'tasks' ? t.goTasks : t.goCalendar, () => go(screen)),
      ],
      // More than the app sends at once, so any number here could be wrong.
      many: [
        h('p', { class: 'quiet' }, t.widgetMany),
        button(screen === 'tasks' ? t.goTasks : t.goCalendar, () => go(screen)),
      ],
      failed: [h('p', { class: 'quiet' }, t.widgetFailed)],
    };
  }

  show(shown: Shown): void {
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#body.replaceChildren(...this.#parts[shown]);
  }
}

type Around = Pick<Page, 't' | 'language' | 'now' | 'choices'>;
/** The widgets of Home that only read what Tasks and Calendar have. */
export class Widgets<One extends Frame> {
  readonly #page: Around;
  readonly #ask: Asks;
  readonly #ring = ring();
  readonly #share = h('strong', { 'aria-hidden': 'true' });
  readonly #week = bars(WEEK, 'green');
  readonly #map = weeksMap(WEEKS);
  readonly #mapList = h('ul', { class: 'unseen' });
  readonly #day = dayLine();
  readonly #dayList = h('ul', { class: 'unseen' });
  readonly #ahead = bars(WEEK, 'blue');
  readonly #tiles: Record<LocalCard, One>;
  /** Only the answers to the last question are drawn. */
  #round = 0;

  constructor(page: Around, make: MakeFrame<One>, ask: Asks) {
    this.#page = page;
    this.#ask = ask;
    const { t } = page;
    this.#tiles = {
      'tasks-today': make(
        'tasks-today',
        t.widgetToday,
        (words) => [
          h(
            'div',
            { class: 'chart-round' },
            h('div', { class: 'chart-middle' }, this.#ring.root, this.#share),
            words
          ),
        ],
        t.nothingDue,
        'tasks'
      ),
      'tasks-week': make(
        'tasks-week',
        t.widgetFinished,
        (words) => [words, this.#week.root],
        t.nothingFinished,
        'tasks'
      ),
      'tasks-map': make(
        'tasks-map',
        t.widgetMap,
        (words) => [words, this.#map.root, this.#mapList],
        t.nothingFinished,
        'tasks'
      ),
      'day-line': make(
        'day-line',
        t.widgetDay,
        (words) => [words, this.#day.root, this.#dayList],
        t.nothingToday,
        'calendar'
      ),
      'week-ahead': make(
        'week-ahead',
        t.widgetAhead,
        (words) => [words, this.#ahead.root],
        t.nothingAhead,
        'calendar'
      ),
    };
  }

  tile(id: LocalCard): One {
    return this.#tiles[id];
  }

  /** Asks only for what the widgets on Home need, and nothing without them. */
  async refresh(shown: ReadonlySet<Card>): Promise<void> {
    // Nobody sees it. The page asks again as soon as it is in front.
    if (document.visibilityState === 'hidden') return;
    this.#round += 1;
    const round = this.#round;
    const now = this.#page.now();
    const has = (...ids: LocalCard[]) => ids.some((id) => shown.has(id));
    const rows = async <Row>(
      isWanted: boolean,
      name: 'tasks' | 'events',
      value: object
    ): Promise<Row[] | null> => {
      if (!isWanted) return null;
      const answer = await this.#ask(name, value);
      return answer.ok && Array.isArray(answer.value) ? answer.value : null;
    };
    const [open, done, events] = await Promise.all([
      rows<ListedTask>(has('tasks-today'), 'tasks', { show: 'open' }),
      rows<ListedTask>(has('tasks-today', 'tasks-week', 'tasks-map'), 'tasks', {
        show: 'done',
      }),
      rows<ListedEvent>(has('day-line', 'week-ahead'), 'events', {
        from: dayOf(now).getTime(),
        to: dayOf(now, WEEK).getTime(),
        first: isoDate(now),
        last: isoDate(dayOf(now, WEEK - 1)),
      }),
    ]);
    if (round !== this.#round) return;
    /** What could not be read is said, and never drawn as zero. */
    const draw = <Data>(
      id: LocalCard,
      data: Data | null,
      run: (data: Data, tile: Frame) => void
    ) => {
      if (!shown.has(id)) return;
      const tile = this.#tiles[id];
      if (data === null) tile.show('failed');
      else run(data, tile);
    };
    draw('tasks-today', open && done && { open, done }, (data, tile) =>
      this.#drawToday(data.open, data.done, now, tile)
    );
    draw('tasks-week', done, (tasks, tile) => this.#drawWeek(tasks, now, tile));
    draw('tasks-map', done, (tasks, tile) => this.#drawMap(tasks, now, tile));
    draw('day-line', events, (all, tile) => this.#drawDay(all, now, tile));
    draw('week-ahead', events, (all, tile) => this.#drawAhead(all, now, tile));
  }

  #drawToday(
    open: ListedTask[],
    finished: ListedTask[],
    now: Date,
    tile: Frame
  ): void {
    const { t } = this.#page;
    const today = todayOf(open, finished, now);
    if (!today) return tile.show('many');
    const { done, left } = today;
    const all = done + left;
    if (all === 0) return tile.show('empty');
    tile.show('chart');
    this.#ring.set(done / all);
    this.#share.textContent = `${done}/${all}`;
    tile.words.textContent = left === 0 ? t.allDone(done) : t.doneOf(done, all);
  }

  /** "Mon 21 Dec: 3 tasks finished" */
  #said({ day, count }: Day, now: Date): string {
    const { t, language } = this.#page;
    const text = count === null ? t.notKnown : t.finishedCount(count);
    return `${shortDate(day, language, now)}: ${text}`;
  }

  #drawWeek(tasks: ListedTask[], now: Date, tile: Frame): void {
    const { t, language } = this.#page;
    const both = finishedOn(tasks, now, 2 * WEEK, isCut(tasks));
    const [before, week] = [both.slice(0, WEEK), both.slice(WEEK)];
    const [sum, earlier] = [sumOf(week), sumOf(before)];
    if (week.every(({ count }) => count === null)) return tile.show('many');
    if (sum === 0 && earlier === 0) return tile.show('empty');
    tile.show('chart');
    const names = dayNames(language, 'sunday');
    this.#week.set(
      week.map((one) => ({
        name: names[one.day.getDay()] ?? '',
        count: one.count,
        said: this.#said(one, now),
      }))
    );
    const words = [sum === null ? t.notKnown : t.finishedCount(sum)];
    if (sum !== null && earlier !== null) words.push(t.than(sum - earlier));
    tile.words.textContent = words.join(' · ');
  }

  #drawMap(tasks: ListedTask[], now: Date, tile: Frame): void {
    const { t, language, choices } = this.#page;
    const begins = choices()['calendar.firstDay'];
    const isPart = isCut(tasks);
    const days = finishedOn(
      tasks,
      now,
      daysOfWeeks(now, WEEKS, begins),
      isPart
    );
    const known = days.filter(({ count }) => count !== null);
    const [first] = known;
    if (!first) return tile.show('many');
    const sum = sumOf(known) ?? 0;
    if (sum === 0 && !isPart) return tile.show('empty');
    tile.show('chart');
    this.#map.set(
      days.map((one) => ({ count: one.count, said: this.#said(one, now) }))
    );
    tile.words.textContent = `${t.finishedCount(sum)} · ${t.since(shortDate(first.day, language, now))}`;
    const weeks = Array.from({ length: WEEKS }, (_, at) =>
      days.slice(at * WEEK, (at + 1) * WEEK)
    ).filter((week) => week.length > 0);
    this.#mapList.replaceChildren(
      ...weeks.map((week) => {
        const count = sumOf(week);
        const from = week[0] ? shortDate(week[0].day, language, now) : '';
        return h(
          'li',
          null,
          `${t.weekFrom(from)}: ${count === null ? t.notKnown : t.finishedCount(count)}`
        );
      })
    );
  }

  #drawDay(all: ListedEvent[], now: Date, tile: Frame): void {
    const { t } = this.#page;
    if (isCut(all)) return tile.show('many');
    const { whole, blocks } = planOf(all, dayOf(now));
    if (whole.length + blocks.length === 0) return tile.show('empty');
    tile.show('chart');
    const said = (event: ListedEvent) => {
      const title = event.title || t.noTitle;
      if (isWhole(event)) return `${t.allDay}: ${title}`;
      const [from, to] = [Number(event.start), Number(event.end)];
      return `${clock(new Date(from))}–${clock(new Date(to))}: ${title}`;
    };
    this.#day.set(
      blocks.map(({ event, ...block }) => ({
        ...block,
        event: {
          hue: hueOf(event.colour),
          said: said(event),
          until: Number(event.end),
        },
      })),
      now
    );
    const at = now.getTime();
    const running = blocks
      .map(({ event }) => event)
      .filter(({ start, end }) => Number(start) <= at && at < Number(end));
    const next = blocks.find(({ event }) => Number(event.start) > at)?.event;
    const [current, ...others] = running;
    const parts = current
      ? [
          t.nowUntil(
            current.title || t.noTitle,
            clock(new Date(Number(current.end)))
          ),
          others.length > 0 && t.alsoNow(others.length),
        ]
      : next
        ? [
            t.nextAt(
              next.title || t.noTitle,
              clock(new Date(Number(next.start)))
            ),
          ]
        : [blocks.length > 0 && t.nothingLeft];
    tile.words.textContent = [
      ...parts,
      whole.length > 0 && t.allDayCount(whole.length),
    ]
      .filter(Boolean)
      .join(' · ');
    this.#dayList.replaceChildren(
      ...[...whole, ...blocks.map(({ event }) => event)].map((event) =>
        h('li', null, said(event))
      )
    );
  }

  #drawAhead(all: ListedEvent[], now: Date, tile: Frame): void {
    const { t, language } = this.#page;
    if (isCut(all)) return tile.show('many');
    const days = eventsOn(all, now, WEEK);
    if (all.length === 0) return tile.show('empty');
    tile.show('chart');
    const names = dayNames(language, 'sunday');
    this.#ahead.set(
      days.map(({ day, count }) => ({
        name: names[day.getDay()] ?? '',
        count,
        said: `${shortDate(day, language, now)}: ${t.eventCount(count)}`,
      }))
    );
    // An event over several days is one event here, and a part of each day below.
    tile.words.textContent = t.eventCount(all.length);
  }
}
