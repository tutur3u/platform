import { watchDraft } from './draft.ts';
import type { SideEvent } from '../shared/side/list.ts';
import { type Block, isWhole, planOf } from './agenda.ts';
import {
  ask,
  type EventRow,
  type ListedEvent,
  type Page,
  read,
  type View,
} from './api.ts';
import {
  arrowsOf,
  type CalendarView,
  moved,
  rangeOf,
  titleOf,
  VIEWS,
} from './calview.ts';
import {
  clock,
  DAY_MS,
  dayNames,
  dayOf,
  daysBetween,
  fromIso,
  hourName,
  isoDate,
  monthOf,
  weekOf,
} from './dates.ts';
import { button, h, iconButton, redraw } from './dom.ts';
import { hueOf } from './hue.ts';
import { aheadOf, calendarSide } from './nextdays.ts';
import { type Draft, eventPanel, newDraft, type Panel } from './panel.ts';
import type { Undo } from './undo.ts';

/** The height of a quarter of an hour in the drawing. */
const QUARTER_PX = 13;
/** So many fit into a day of the month; a line tells about the others. */
const MOST_A_DAY = 2;
const DRAFT = 'draft';
/** An event in the drawing: saved, or still being written. */
type Shown = Omit<Draft, 'description'> & { id: string; origin?: string };

export type CalendarPeriod = {
  from: number;
  to: number;
  ahead: ReturnType<typeof aheadOf>;
  background: boolean;
  current(): boolean;
  grid(events: ListedEvent[], missing?: Set<number>, failed?: boolean): void;
  side(events: ListedEvent[] | null, problem?: string): void;
};

export type CalendarReader = {
  period(request: CalendarPeriod): Promise<void>;
  open(id: string): void;
  /** It comes from a calendar that is no longer synced. */
  isOld?(event: { origin?: string }): boolean;
  status(
    state:
      | 'loading'
      | 'moving'
      | 'empty'
      | 'ready'
      | { error?: string; at?: number }
  ): void;
};

export class Calendar implements View {
  #view: CalendarView = 'week';
  /** With which one it opens, as Settings said last. */
  #opens: CalendarView = 'week';
  /** The day that is showing, or one of the week or month. */
  #day: Date;
  /** That day is today, so Day goes on to the new one after midnight. */
  #isToday = true;
  #events: ListedEvent[] = [];
  #panel: Panel | null = null;
  #draft: Draft | null = null;
  /** Open the day or week at a sensible hour, once for each. */
  #scrollTo = true;
  #round = 0;
  #shownRange = '';
  #missing?: Set<number>;
  #failed = false;
  #opening = 0;
  #aheadDay = '';
  #ahead: ListedEvent[] = [];
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #top: HTMLElement;
  readonly #main: HTMLElement;
  readonly #head = h('div', { class: 'days-head' });
  readonly #days: HTMLElement;
  readonly #month = h('div', { class: 'month' });
  readonly #work: HTMLElement;

  readonly #reader?: CalendarReader;

  constructor(page: Page, undo: Undo, reader?: CalendarReader) {
    this.#reader = reader;
    this.#page = page;
    this.#undo = undo;
    this.#day = dayOf(page.now());
    this.#top = h(
      'header',
      { class: 'top' },
      h('strong', null, page.t.calendar)
    );
    this.#days = h('div', {
      class: 'days',
      tabindex: 0,
      role: 'region',
      'aria-label': page.t.week,
    });
    this.#main = h('main', { class: 'content' });
    this.#work = h('div', { class: 'work' }, this.#main);
  }

  parts(): HTMLElement[] {
    return [this.#top, this.#work];
  }

  canUpdate(): boolean {
    return !this.#panel;
  }

  async save(): Promise<boolean> {
    return (await this.#panel?.save()) ?? true;
  }

  /** Also from Home, and from the search, for an event of any day. */
  async open(id: string): Promise<void> {
    if (this.#reader) return this.#reader.open(id);
    const turn = ++this.#opening;
    if (this.#panel?.id === id) return this.#panel.focus();
    if (!(await this.#leave())) return;
    const current = watchDraft(
      () => this.#panel,
      () => this.#opening
    );
    const event = await read<EventRow | null>(
      'read',
      { kind: 'event', id },
      null
    );
    if (turn !== this.#opening || !current() || this.#panel) return;
    if (!event || event.deleted_at !== null) return this.refresh();
    // The person may have left the page at another week.
    if (!this.#events.some((one) => one.id === id)) {
      const { first, start } = event;
      this.#dayIs(first === null ? new Date(Number(start)) : fromIso(first));
      this.#scrollTo = true;
    }
    this.#show(event, event);
    await this.refresh();
  }

  async addNew(start?: Date): Promise<void> {
    if (this.#reader) return;
    const turn = ++this.#opening;
    if (!(await this.#leave()) || turn !== this.#opening) return;
    this.#draft = newDraft(start ?? this.#freeHour());
    this.#show(null, this.#draft);
    this.#draw();
  }

  async close(): Promise<void> {
    this.#opening++;
    const panel = this.#panel;
    if (!panel || !(await this.#leave())) return;
    await this.refresh();
    this.#main
      .querySelector<HTMLElement>(`[data-key="${panel.id ?? 'new'}"]`)
      ?.focus();
  }

  done(event: SideEvent): void {
    if (event.is === 'do' && event.action === 'add') void this.addNew();
    if (event.is === 'do' && event.action === 'retry') void this.refresh();
    if (event.is === 'open' && this.#ahead.some(({ id }) => id === event.id))
      void this.open(event.id);
  }

  /** Somebody who chose another day, or has an event open, stays there. */
  #goOnTo(today: Date): void {
    if (daysBetween(this.#day, today) === 0) return;
    this.#day = today;
    this.#scrollTo = true;
  }

  #dayIs(day: Date): void {
    this.#day = day;
    this.#isToday = daysBetween(day, this.#page.now()) === 0;
  }

  /** Read the next seven days again after midnight, even on a different week. */
  tick(): void {
    if (isoDate(this.#page.now()) !== this.#aheadDay) {
      void this.refresh();
      return;
    }
    this.#draw();
  }

  /** At the start, and at once when it is chosen in Settings. */
  #openAsChosen(): void {
    const opens = this.#page.choices()['calendar.view'];
    if (opens === this.#opens) return;
    this.#opens = opens;
    this.#view = opens;
    this.#scrollTo = true;
  }

  async refresh(background = false): Promise<void> {
    const round = ++this.#round;
    this.#openAsChosen();
    const now = this.#page.now();
    if (this.#view === 'day' && this.#isToday && !this.#panel)
      this.#goOnTo(dayOf(now));
    const { first, days } = this.#range();
    const to = dayOf(first, days);
    const ahead = aheadOf(now);
    const reader = this.#reader;
    if (reader) {
      const range = first.getTime() + '/' + to.getTime();
      const moving = !!this.#shownRange && this.#shownRange !== range;
      if (!background) reader.status(moving ? 'moving' : 'loading');
      return reader.period({
        from: first.getTime(),
        to: to.getTime(),
        ahead,
        background: background && !moving,
        current: () => round === this.#round,
        grid: (events, missing, failed) => {
          this.#shownRange = range;
          this.#events = events;
          this.#missing = missing;
          this.#failed = !!failed;
          this.#draw();
        },
        side: (events, problem) => this.#upcoming(now, events, problem),
      });
    }
    const future = read<ListedEvent[] | null>('events', ahead, null);
    const events = await read<ListedEvent[]>(
      'events',
      {
        from: first.getTime(),
        to: to.getTime(),
        first: isoDate(first),
        last: isoDate(dayOf(to, -1)),
      },
      []
    );
    const next = await future;
    if (round !== this.#round) return;
    const error = next ? undefined : this.#page.t.eventsUnavailable;
    this.#upcoming(now, next, error);
    this.#events = events;
    this.#draw();
  }

  #upcoming(now: Date, upcoming: ListedEvent[] | null, problem?: string) {
    this.#aheadDay = isoDate(now);
    this.#ahead = upcoming ?? [];
    const { t, language } = this.#page;
    const side = calendarSide(
      { events: upcoming, open: this.#panel?.id ?? null },
      { t, language, now }
    );
    if (problem) {
      side.isLoading = false;
      side.message = {
        text: problem,
        isFault: true,
        action: { id: 'retry', text: t.tryAgain },
      };
    }
    if (this.#reader) delete side.create;
    this.#page.side(side);
  }

  #waiting(day: Date) {
    if (!this.#missing?.has(day.getTime())) return null;
    const { t } = this.#page;
    const label = this.#failed ? t.eventsUnavailable : t.calendarReading;
    return h('span', { class: 'waiting' }, label);
  }

  /** The next full hour today; elsewhere, nine o'clock on the first day. */
  #freeHour(): Date {
    const now = this.#page.now();
    const { first, days } = this.#range();
    const ahead = daysBetween(first, now);
    if (ahead < 0 || ahead >= days) {
      const day = this.#view === 'month' ? monthOf(this.#day) : first;
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9);
    }
    const today = [now.getFullYear(), now.getMonth(), now.getDate()] as const;
    return new Date(...today, now.getHours() + 1);
  }

  #range(): { first: Date; days: number } {
    const begins = this.#page.choices()['calendar.firstDay'];
    return rangeOf(this.#view, this.#day, begins);
  }

  #show(event: EventRow | null, draft: Draft): void {
    const { t } = this.#page;
    const close = () => {
      if (this.#panel === panel) void this.close();
    };
    const panel: Panel = eventPanel(
      {
        page: this.#page,
        saved: () => void this.refresh(),
        close,
        cancelled: () => {
          if (this.#panel !== panel) return;
          this.#drop();
          this.#draw();
        },
        deleted: (id, name) => void this.#remove(id, name || t.noTitle),
        drafted: (changed) => {
          if (this.#panel !== panel) return;
          this.#draft = changed;
          this.#draw();
        },
        added: () => {
          if (this.#panel !== panel) return;
          this.#drop();
          void this.refresh();
        },
      },
      event,
      draft
    );
    this.#panel = panel;
    this.#work.append(this.#panel.root);
    this.#work.classList.add('with-entry');
    this.#panel.focus();
  }

  async #leave(): Promise<boolean> {
    const panel = this.#panel;
    if (!panel) return true;
    if (!(await panel.leave())) return false;
    // Successful creation closes its own draft before leave() resolves.
    if (!this.#panel && panel.id === null) return true;
    if (this.#panel !== panel) return false;
    this.#drop();
    return true;
  }

  #drop(): void {
    this.#panel?.root.remove();
    this.#panel = null;
    this.#draft = null;
    this.#work.classList.remove('with-entry');
  }

  async #remove(id: string, name: string): Promise<void> {
    const panel = this.#panel;
    if (panel?.id !== id || !(await panel.leave()) || panel !== this.#panel)
      return;
    const current = watchDraft(
      () => this.#panel,
      () => this.#opening
    );
    panel.root.inert = true;
    const answer = await ask('remove', { kind: 'event', id });
    panel.root.inert = false;
    if (!answer.ok) {
      const again = () => void this.#remove(id, name);
      return this.#undo.failed(answer.why, name, again);
    }
    if (current()) this.#drop();
    this.#undo.show(this.#page.t.inTrash(name), async () => {
      await ask('bringBack', { kind: 'event', id });
      await this.refresh();
    });
    await this.refresh();
  }

  #go(day: Date, view = this.#view): void {
    // Between Day, Week and Month the day stays what it was.
    if (day !== this.#day) this.#dayIs(day);
    this.#view = view;
    this.#scrollTo = true;
    void this.refresh();
  }

  #move(by: number): void {
    this.#go(moved(this.#view, this.#day, by));
  }

  #draw(): void {
    this.#drawTop();
    const { t } = this.#page;
    const events = this.#draft
      ? [
          ...this.#events,
          {
            ...this.#draft,
            title: this.#draft.title || t.newEvent,
            id: DRAFT,
          },
        ]
      : this.#events;
    const isMonth = this.#view === 'month';
    const parts = isMonth ? [this.#month] : [this.#head, this.#days];
    if (this.#main.firstChild !== parts[0])
      this.#main.replaceChildren(...parts, this.#undoRow());
    if (isMonth) this.#drawMonth(events);
    else this.#drawDays(events);
  }

  #undoPlace: HTMLElement | null = null;
  #undoRow(): HTMLElement {
    this.#undoPlace ??= this.#undo.place('calendar');
    return this.#undoPlace;
  }

  #drawTop(): void {
    const { t, language, choices } = this.#page;
    const [before, after] = arrowsOf(this.#view, t);
    const begins = choices()['calendar.firstDay'];
    const views = VIEWS.map((view) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(view === this.#view),
          'data-key': view,
          click: () => this.#go(this.#day, view),
        },
        t[view]
      )
    );
    redraw(
      this.#top,
      h('strong', null, t.calendar),
      iconButton(before, 'back', () => this.#move(-1), {
        'data-key': 'before',
      }),
      button(t.today, () => this.#go(dayOf(this.#page.now())), {
        'data-key': 'today',
      }),
      iconButton(after, 'next', () => this.#move(1), { 'data-key': 'after' }),
      h('h1', null, titleOf(this.#view, this.#day, begins, language)),
      h(
        'div',
        { class: 'right' },
        h(
          'div',
          { class: 'choice', role: 'group', 'aria-label': t.view },
          ...views
        ),
        !this.#reader &&
          iconButton(t.trash, 'trash', () => this.#page.showTrash(), {
            'data-key': 'trash',
          }),
        !this.#reader &&
          button(t.addNewEvent, () => void this.addNew(), {
            kind: 'main',
            name: 'plus',
            'data-key': 'new',
          })
      )
    );
  }

  #isChosen(id: string): boolean {
    return id === (this.#draft ? DRAFT : this.#panel?.id);
  }

  #event(
    event: Shown,
    more: Record<string, unknown>,
    ...inside: (Node | string)[]
  ): HTMLElement {
    const chosen = this.#isChosen(event.id) ? ' chosen' : '';
    const isOld = this.#reader?.isOld?.(event) === true;
    return h(
      'button',
      {
        type: 'button',
        class: `event c-${hueOf(event.colour)}${chosen}${isOld ? ' old' : ''}`,
        ...(isOld && { title: this.#page.t.syncOldEvent }),
        'data-key': event.id,
        click: (click: Event) => {
          click.stopPropagation();
          if (event.id === DRAFT) this.#panel?.focus();
          else void this.open(event.id);
        },
        ...more,
      },
      ...inside
    );
  }

  #block({ event, from, span, lane }: Block<Shown>): HTMLElement {
    const [start, end] = [event.start, event.end].map((at) =>
      clock(new Date(at ?? 0))
    );
    const place = event.location && span > 4 ? `, ${event.location}` : '';
    return this.#event(
      event,
      { 'data-from': from, 'data-span': span, 'data-lane': lane },
      h('span', { class: 'what' }, event.title || this.#page.t.noTitle),
      h(
        'small',
        null,
        start ?? '',
        h('span', { class: 'to' }, `–${end}${place}`)
      )
    );
  }

  #dayNames(): string[] {
    const { choices, language } = this.#page;
    return dayNames(language, choices()['calendar.firstDay']);
  }

  /** The hours of one day, or of the seven days of a week. */
  #drawDays(events: Shown[]): void {
    const { t, language } = this.#page;
    const now = this.#page.now();
    const { first, days: length } = this.#range();
    const days = Array.from({ length }, (_, at) => dayOf(first, at));
    const names = dayNames(language, 'sunday');
    const isAlone = length === 1;
    this.#head.setAttribute('class', isAlone ? 'days-head one' : 'days-head');
    this.#days.setAttribute('aria-label', isAlone ? t.day : t.week);
    const plans = days.map((day) => planOf(events, day));
    const isToday = (day: Date) => daysBetween(day, now) === 0;
    redraw(
      this.#head,
      h('span', null),
      ...days.map((day) =>
        h(
          'div',
          isToday(day) ? { class: 'today', 'aria-current': 'date' } : null,
          names[day.getDay()] ?? '',
          h('b', null, String(day.getDate()))
        )
      ),
      h('div', { class: 'whole-name' }, t.allDay),
      ...plans.map(({ whole }, at) => {
        const shown = whole.slice(0, 5);
        const event = (one: Shown) =>
          this.#event(one, {}, one.title || t.noTitle);
        const day = days[at] as Date;
        return h(
          'div',
          { class: 'whole' },
          ...shown.map(event),
          whole.length > 5 &&
            h(
              'details',
              null,
              h('summary', null, `+${whole.length - 5} ${t.moreEvents}`),
              ...whole.slice(5).map(event)
            ),
          this.#waiting(day)
        );
      })
    );
    const minutes = now.getHours() * 60 + now.getMinutes();
    redraw(
      this.#days,
      h(
        'div',
        { class: isAlone ? 'days-grid one' : 'days-grid' },
        h(
          'div',
          { class: 'hours' },
          ...Array.from({ length: 24 }, (_, hour) =>
            h('span', null, hourName(hour))
          )
        ),
        ...plans.map(({ blocks }, at) => {
          const day = days[at] as Date;
          return h(
            'div',
            {
              class: isToday(day) ? 'day today' : 'day',
              click: this.#reader
                ? undefined
                : (click: MouseEvent) => this.#clickedAt(day, click),
            },
            ...blocks.map((block) => this.#block(block)),
            isToday(day) &&
              h('i', {
                class: 'now',
                'data-from': Math.floor(minutes / 15) + 1,
              })
          );
        })
      )
    );
    if (!this.#scrollTo || !this.#days.isConnected) return;
    this.#scrollTo = false;
    // One hour before the first event or the present time.
    const starts = plans.flatMap(({ blocks }) =>
      blocks.map(({ from }) => from - 1)
    );
    if (days.some(isToday)) starts.push(minutes / 15);
    const top = starts.length > 0 ? Math.min(...starts) : 32;
    // A little less, or the name of that hour is cut in half.
    const above = (Math.floor(top) - 4) * QUARTER_PX - 10;
    this.#days.scrollTop = Math.max(0, above);
  }

  /** An empty place among the hours: a new event at that half hour. */
  #clickedAt(day: Date, click: MouseEvent): void {
    const box = (click.currentTarget as HTMLElement).getBoundingClientRect();
    const half = Math.floor((click.clientY - box.top) / (2 * QUARTER_PX));
    const date = [day.getFullYear(), day.getMonth(), day.getDate()] as const;
    void this.addNew(new Date(...date, 0, 30 * Math.max(0, half)));
  }

  #drawMonth(events: Shown[]): void {
    const { t } = this.#page;
    const now = this.#page.now();
    const { first, days } = this.#range();
    const cells = Array.from({ length: days }, (_, at) => {
      const day = dayOf(first, at);
      const { whole, blocks } = planOf(events, day);
      const here = [...whole, ...blocks.map(({ event }) => event)];
      const today = daysBetween(day, now) === 0;
      const other = day.getMonth() !== this.#day.getMonth();
      const openWeek = (click: Event) => {
        click.stopPropagation();
        this.#go(day, 'week');
      };
      const more = here.length - MOST_A_DAY;
      return h(
        'div',
        {
          class: `cell${other ? ' other' : ''}${today ? ' today' : ''}`,
          click: openWeek,
        },
        h(
          'button',
          {
            type: 'button',
            class: 'number',
            'data-key': isoDate(day),
            click: openWeek,
            ...(today && { 'aria-current': 'date' }),
          },
          String(day.getDate())
        ),
        this.#waiting(day),
        ...here.slice(0, MOST_A_DAY).map((event) => {
          // Only on the day it starts; later it goes on from midnight.
          const timed = !isWhole(event) && Number(event.start) >= day.getTime();
          return this.#event(
            event,
            {},
            ...(timed
              ? [h('time', null, clock(new Date(event.start ?? 0)))]
              : []),
            event.title || t.noTitle
          );
        }),
        more > 0 &&
          h(
            'button',
            { type: 'button', class: 'more', click: openWeek },
            `+${more}`,
            h('span', null, ` ${t.moreEvents}`)
          )
      );
    });
    redraw(
      this.#month,
      ...this.#dayNames().map((name) => h('div', { class: 'name' }, name)),
      ...cells
    );
  }
}

/** "1 hour 30 minutes", or nothing for a day and more. */
export function lengthText(event: ListedEvent, { t }: Page): string {
  const length = Number(event.end) - Number(event.start);
  if (event.first !== null || length === 0 || length >= DAY_MS) return '';
  const minutes = Math.max(1, Math.round(length / 60_000));
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 && t.hours(hours), rest > 0 && t.minutes(rest)]
    .filter(Boolean)
    .join(' ');
}
