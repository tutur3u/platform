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
  isoDate,
  monthOf,
} from './dates.ts';
import { button, h, iconButton, redraw } from './dom.ts';
import { aheadOf, calendarSide } from './nextdays.ts';
import {
  type Draft,
  eventPanel,
  hueOf,
  newDraft,
  type Panel,
} from './panel.ts';
import type { Undo } from './undo.ts';

/** The height of a quarter of an hour in the drawing. */
const QUARTER_PX = 13;
/** So many fit into a day of the month; a line tells about the others. */
const MOST_A_DAY = 2;
const DRAFT = 'draft';
/** An event in the drawing: saved, or still being written. */
type Shown = Omit<Draft, 'description'> & { id: string };

export class Calendar implements View {
  #view: CalendarView = 'week';
  /** The day that is showing, or one of the week or month. */
  #day: Date;
  /** That day is today, so Day and 4 days go on to the new one after midnight. */
  #isToday = true;
  #events: ListedEvent[] = [];
  #panel: Panel | null = null;
  #draft: Draft | null = null;
  /** Open the hours at a sensible one, once for each period. */
  #scrollTo = true;
  #round = 0;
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

  constructor(page: Page, undo: Undo) {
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

  async refresh(): Promise<void> {
    const round = ++this.#round;
    const now = this.#page.now();
    const rolling = this.#view === 'day' || this.#view === 'fourDays';
    if (rolling && this.#isToday && !this.#panel) this.#goOnTo(dayOf(now));
    const { first, days } = this.#range();
    const to = dayOf(first, days);
    const ahead = aheadOf(now);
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
    const upcoming = await future;
    if (round !== this.#round) return;
    this.#aheadDay = ahead.first;
    this.#ahead = upcoming ?? [];
    const { t, language } = this.#page;
    const side = calendarSide(
      { events: this.#ahead, open: this.#panel?.id ?? null },
      { t, language, now }
    );
    if (!upcoming)
      side.message = {
        text: t.eventsUnavailable,
        isFault: true,
        action: { id: 'retry', text: t.tryAgain },
      };
    this.#page.side(side);
    this.#events = events;
    this.#draw();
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
    return rangeOf(this.#view, this.#day);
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
          // Midnight may have passed while the event was being written.
          void this.refresh();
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
    // From one view to another the day stays what it was.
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
    const { t, language } = this.#page;
    const [before, after] = arrowsOf(this.#view, t);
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
      h('h1', null, titleOf(this.#view, this.#day, language)),
      h(
        'div',
        { class: 'right' },
        h(
          'div',
          { class: 'choice', role: 'group', 'aria-label': t.view },
          ...views
        ),
        iconButton(t.trash, 'trash', () => this.#page.showTrash(), {
          'data-key': 'trash',
        }),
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
    return h(
      'button',
      {
        type: 'button',
        class: `event c-${hueOf(event.colour)}${chosen}`,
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
    const name = event.title || this.#page.t.noTitle;
    const title = `${name} ${start}–${end}${place}`;
    return this.#event(
      event,
      { 'data-from': from, 'data-span': span, 'data-lane': lane, title },
      h('span', { class: 'what' }, name),
      h(
        'small',
        null,
        start ?? '',
        h('span', { class: 'to' }, `–${end}${place}`)
      )
    );
  }

  /** The same time grid for one, four or seven days. */
  #drawDays(events: Shown[]): void {
    const { t, language } = this.#page;
    const now = this.#page.now();
    const { first, days: length } = this.#range();
    const days = Array.from({ length }, (_, at) => dayOf(first, at));
    const names = dayNames(language);
    const size = length === 1 ? ' one' : length === 4 ? ' four' : '';
    this.#head.setAttribute('class', 'days-head' + size);
    this.#days.setAttribute('aria-label', t[this.#view]);
    const plans = days.map((day) => planOf(events, day));
    const isToday = (day: Date) => daysBetween(day, now) === 0;
    redraw(
      this.#head,
      h('span', null),
      ...days.map((day) =>
        h(
          'div',
          isToday(day) ? { class: 'today', 'aria-current': 'date' } : null,
          names[(day.getDay() + 6) % 7] ?? '',
          h('b', null, String(day.getDate()))
        )
      ),
      h('div', { class: 'whole-name' }, t.allDay),
      ...plans.map(({ whole }) =>
        h(
          'div',
          { class: 'whole' },
          ...whole.map((event) =>
            this.#event(event, {}, event.title || t.noTitle)
          )
        )
      )
    );
    const minutes = now.getHours() * 60 + now.getMinutes();
    redraw(
      this.#days,
      h(
        'div',
        { class: 'days-grid' + size },
        h(
          'div',
          { class: 'hours' },
          ...Array.from({ length: 24 }, (_, hour) =>
            h('span', null, `${String(hour).padStart(2, '0')}:00`)
          )
        ),
        ...plans.map(({ blocks }, at) => {
          const day = days[at] as Date;
          return h(
            'div',
            {
              class: isToday(day) ? 'day today' : 'day',
              click: (click: MouseEvent) => this.#clickedAt(day, click),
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

  /** An empty place in a day: a new event at that half hour. */
  #clickedAt(day: Date, click: MouseEvent): void {
    const box = (click.currentTarget as HTMLElement).getBoundingClientRect();
    const half = Math.floor((click.clientY - box.top) / (2 * QUARTER_PX));
    const date = [day.getFullYear(), day.getMonth(), day.getDate()] as const;
    void this.addNew(new Date(...date, 0, 30 * Math.max(0, half)));
  }

  #drawMonth(events: Shown[]): void {
    const { t, language } = this.#page;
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
      ...dayNames(language).map((name) => h('div', { class: 'name' }, name)),
      ...cells
    );
  }
}

/** "1 hour 30 minutes", or nothing for a day and more. */
export function lengthText(event: ListedEvent, { t }: Page): string {
  const length = Number(event.end) - Number(event.start);
  if (event.first !== null || length >= DAY_MS) return '';
  const minutes = Math.max(1, Math.round(length / 60_000));
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 && t.hours(hours), rest > 0 && t.minutes(rest)]
    .filter(Boolean)
    .join(' ');
}
