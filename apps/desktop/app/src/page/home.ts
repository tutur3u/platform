import { editor } from '../shared/home-editor.ts';
import {
  localWidgets,
  spans,
  type Card,
  type Layout,
  type LayoutSnapshot,
} from '../shared/home-layout.ts';
import { watchDraft } from './draft.ts';
import type { PageState } from '../main/this-mac/calls.ts';
import { isWhole } from './agenda.ts';
import {
  ask,
  type ListedEvent,
  type ListedTask,
  type ListRow,
  type Page,
  read,
  type View,
} from './api.ts';
import { lengthText } from './calendar.ts';
import { clock, dayOf, isoDate, longDate, shortDate } from './dates.ts';
import { button, h, icon, iconButton, marked, redraw } from './dom.ts';
import { Find } from './find.ts';
import type { Icon } from './icons.ts';
import { hueOf } from './hue.ts';
import { tick } from './subtasks.ts';
import { AddTask, taskRow } from './tasks.ts';
import type { Text } from './text.ts';
import type { Undo } from './undo.ts';
import { Tile, Widgets } from './widgets.ts';

const SHOWN_TASKS = 5;

/** The one line below the greeting, or nothing. */
function noteOf(
  { note, home }: PageState,
  { t, language, now }: Page
): HTMLElement | null {
  if (!note && home !== 'earlier') return null;
  const line = (
    text: string,
    end: HTMLElement,
    { name = 'mac' as Icon, more = '', role }: Partial<Line> = {}
  ) =>
    h(
      'div',
      { class: `note${more}` },
      icon(name),
      h('p', { role }, ...marked(text)),
      end
    );
  const close = iconButton(t.close, 'x', () => void ask('closeNote'));
  const remind = (text: string) =>
    line(
      `${text} ${t.noteExport}`,
      button(t.stopReminding, () => void ask('closeNote'), { kind: 'plain' }),
      { more: ' reminder' }
    );
  if (home === 'earlier')
    return h(
      'div',
      { class: 'note', role: 'alert' },
      icon('mac'),
      h('p', null, t.noteEarlier)
    );
  if (!note) return null;
  switch (note.is) {
    case 'first': {
      const signIn = () => void ask('signIn');
      const banner = line(
        t.noteFirst,
        button(t.signIn, signIn, { kind: 'main' })
      );
      banner.append(close);
      return banner;
    }
    case 'here':
      return line(t.noteHere, close);
    case 'stays':
      return line(t.noteStays, close);
    case 'never':
      return remind(t.noteNever);
    case 'old':
      return remind(t.noteOld(note.days));
    case 'older': {
      const date = shortDate(new Date(note.changed), language, now());
      return line(t.noteOlder(date), close, { name: 'book' });
    }
    case 'nearly-full':
      return line(t.noteFull, close, { name: 'book' });
    case 'copy-failed':
      return line(t.noteCopyFailed, close, { name: 'file' });
    case 'imported':
      return line(importedText(note, t), close, {
        name: 'book',
        role: 'status',
      });
  }
}
type Line = { name: Icon; more: string; role: string };

type Imported = Extract<PageState['note'], { is: 'imported' }>;
/** It names only what is not zero. */
function importedText(note: Imported, t: Text): string {
  const { added, copied, broughtBack, trash } = note;
  const parts = [
    added > 0 && t.importedNew(added),
    copied > 0 && t.importedCopies(copied),
    broughtBack > 0 && t.importedBack(broughtBack),
  ].filter(Boolean);
  const all = `${t.imported(added + copied + broughtBack)} ${parts.join(', ')}.`;
  return trash > 0 ? `${all} ${t.importedTrash(trash)}` : all;
}

export class Home implements View {
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #hello = h('div', { class: 'hello' });
  readonly #note = h('div', { hidden: true });
  readonly #agenda = h('div', null);
  readonly #tasks = h('div', null);
  readonly #add: AddTask;
  readonly #find: Find;
  readonly #columns: HTMLElement;
  readonly #main: HTMLElement;
  readonly #top: HTMLElement;
  readonly #below: HTMLElement;
  #round = 0;
  readonly #toolbar = h('div', null);
  readonly #grid = h('div', { class: 'home-grid' });
  readonly #tiles = new Map<Card, HTMLElement>();
  readonly #widgets: Widgets<Tile>;
  /** The cards on Home now. Empty until the layout is known. */
  #cards: ReadonlySet<Card> = new Set();
  #editor?: ReturnType<typeof editor>;
  #loading = false;

  async #layout() {
    if (this.#editor || this.#loading) return;
    this.#loading = true;
    const result = await ask('homeLayout');
    this.#loading = false;
    const { t, language } = this.#page;
    if (!result.ok) {
      this.#toolbar.replaceChildren(
        button(
          language === 'vi' ? 'Thử lại' : 'Try again',
          () => void this.#layout()
        )
      );
      return;
    }
    const initial = result.value as LayoutSnapshot & { layout: Layout };
    const tasks = this.#tiles.get('tasks')!;
    const hasTasks = (layout: Layout) =>
      layout.some((item) => item.id === 'tasks');
    const show = (layout: Layout) => {
      // A conflicting persisted layout can hide Tasks while a draft is open.
      // Keep the original form, including the list, error and copy action.
      if (hasTasks(layout)) this.#tasks.before(this.#add.root);
      else if (!this.#add.canUpdate()) this.#grid.before(this.#add.root);
      const full = spans(layout);
      const tiles = layout.map(({ id }) => {
        const tile = this.#tiles.get(id)!;
        tile.toggleAttribute('data-full', full.has(id));
        return tile;
      });
      this.#grid.replaceChildren(...tiles);
      const before = this.#cards;
      this.#cards = new Set(layout.map(({ id }) => id));
      // A move or another width needs no new answers.
      if (localWidgets.some((id) => this.#cards.has(id) && !before.has(id)))
        void this.#widgets.refresh(this.#cards);
    };
    show(initial.layout);
    this.#editor = editor(
      {
        language,
        grid: this.#grid,
        toolbar: this.#toolbar,
        labels: {
          calendar: t.today,
          tasks: t.openTasks,
          'tasks-today': t.widgetToday,
          'tasks-week': t.widgetFinished,
          'tasks-map': t.widgetMap,
          'day-line': t.widgetDay,
          'week-ahead': t.widgetAhead,
        },
        show,
        beforeChange: (next) => {
          if (hasTasks(next) || this.#add.canUpdate()) return null;
          this.#add.focus();
          return language === 'vi'
            ? 'Hãy lưu hoặc xóa bản nháp trước khi ẩn Việc cần làm.'
            : 'Save or clear your draft before hiding Tasks.';
        },
        read: async () => {
          const answer = await ask('homeLayout');
          return answer.ok ? (answer.value as LayoutSnapshot) : null;
        },
        save: async (layout, revision) => {
          tasks.inert = !hasTasks(layout);
          try {
            const answer = await ask('customizeHome', { layout, revision });
            return answer.ok ? (answer.value as LayoutSnapshot) : null;
          } finally {
            tasks.inert = false;
          }
        },
      },
      initial
    );
  }

  constructor(page: Page, undo: Undo) {
    this.#page = page;
    this.#undo = undo;
    const { t } = page;
    const finishDraft = () => {
      discard.hidden = true;
      if (this.#add.root.parentElement !== this.#tasks.parentElement)
        this.#tasks.before(this.#add.root);
    };
    const discard = button(
      t.discard,
      () => {
        if (!this.#add.discardDraft()) return;
        finishDraft();
        if (this.#add.root.isConnected) this.#add.focus();
        else
          this.#toolbar
            .querySelector<HTMLButtonElement>('.home-toggle')
            ?.focus();
      },
      { kind: 'plain', hidden: true }
    );
    this.#add = new AddTask(page, () => {
      finishDraft();
      void this.refresh();
    });
    this.#add.root.append(discard);
    this.#add.root.addEventListener('input', () => {
      discard.hidden =
        this.#add.canUpdate() &&
        !this.#add.root.querySelector('[role="alert"]');
    });
    this.#below = undo.place('home');
    this.#top = h('header', { class: 'top' }, h('strong', null, t.home));
    const newEvent = button(t.addNewEvent, page.newEvent, {
      kind: 'plain',
      name: 'plus',
    });
    const all = button(t.allOpen, () => page.go('tasks'), { kind: 'plain' });
    const sections = [
      h(
        'section',
        null,
        h('div', { class: 'head' }, h('h2', null, t.today), newEvent),
        this.#agenda
      ),
      h(
        'section',
        null,
        h('div', { class: 'head' }, h('h2', null, t.openTasks), all),
        this.#add.root,
        this.#tasks
      ),
    ];
    (['calendar', 'tasks'] as const).forEach((id, index) => {
      const section = sections[index]!;
      section.dataset.widget = id;
      section.setAttribute(
        'aria-label',
        id === 'calendar' ? t.today : t.openTasks
      );
      const head = section.querySelector<HTMLElement>('.head')!;
      head.dataset.widgetTitle = '';
      head.querySelector('button')?.setAttribute('data-view-action', '');
      head.prepend(h('div', { 'data-tools': '' }));
      this.#tiles.set(id, section);
    });
    this.#widgets = new Widgets(page, (...one) => new Tile(page, ...one), ask);
    for (const id of localWidgets)
      this.#tiles.set(id, this.#widgets.tile(id).root);
    this.#columns = h(
      'div',
      { class: 'home-widgets' },
      this.#toolbar,
      this.#grid
    );
    this.#find = new Find(page, (isOn) => {
      this.#columns.hidden = isOn;
    });
    this.#main = h(
      'main',
      { class: 'home' },
      this.#hello,
      this.#note,
      this.#find.root,
      this.#find.results,
      this.#columns
    );
  }

  parts(): HTMLElement[] {
    return [this.#top, this.#main, this.#below];
  }

  canUpdate(): boolean {
    return !this.#editor?.saving() && this.#add.canUpdate();
  }

  async settled(): Promise<boolean> {
    return this.#editor?.settled() ?? true;
  }

  async save(): Promise<boolean> {
    if (!(await this.settled())) return false;
    const saved = await this.#add.add();
    // What could not be saved must be seen, not hidden behind the results.
    if (!saved) this.#find.clear();
    return saved;
  }

  /** The page that the accounts have, too, shows Home instead of this one. */
  #isElsewhere = false;

  setState(state: PageState): void {
    this.#isElsewhere = state.home === 'elsewhere';
    this.#top.hidden = this.#main.hidden = this.#isElsewhere;
    const note = noteOf(state, this.#page);
    this.#note.hidden = !note;
    this.#note.replaceChildren(...(note ? [note] : []));
  }

  async refresh(): Promise<void> {
    if (this.#isElsewhere) return;
    void this.#layout();
    void this.#find.refresh();
    void this.#widgets.refresh(this.#cards);
    this.#round++;
    const current = watchDraft(
      () => this.#page,
      () => this.#round
    );
    const { t, language } = this.#page;
    const now = this.#page.now();
    const today = dayOf(now);
    const hour = now.getHours();
    const hello = hour < 12 ? t.morning : hour < 18 ? t.afternoon : t.evening;
    this.#hello.replaceChildren(
      h('h1', null, hello),
      h('span', { class: 'quiet' }, longDate(now, language, now))
    );
    void read<ListedEvent[]>(
      'events',
      {
        from: today.getTime(),
        to: dayOf(now, 1).getTime(),
        first: isoDate(today),
        last: isoDate(today),
      },
      []
    ).then((events) => {
      if (current()) this.#drawAgenda(events, today);
    });
    const tasksAndLists = Promise.all([
      read<ListedTask[]>('tasks', { show: 'open' }, []),
      read<ListRow[]>('lists', {}, []),
    ]);
    const [tasks, lists] = await tasksAndLists;
    if (!current()) return;
    this.#add.update(lists, null);
    const done = (task: ListedTask, isDone: boolean) =>
      tick(this.#page, this.#undo, task, isDone, () => this.refresh());
    redraw(
      this.#tasks,
      tasks.length > 0 &&
        h(
          'ul',
          { class: 'rows rows-below' },
          ...tasks.slice(0, SHOWN_TASKS).map((task) =>
            taskRow(task, this.#page, {
              lists,
              open: (id) => this.#page.open('task', id),
              tick: (one, isDone) => void done(one, isDone),
            })
          )
        )
    );
  }

  #drawAgenda(events: ListedEvent[], today: Date): void {
    const { t } = this.#page;
    const whole = (event: ListedEvent) => isWhole(event);
    const sorted = [
      ...events.filter(whole),
      ...events.filter((event) => !whole(event)),
    ];
    redraw(
      this.#agenda,
      sorted.length === 0
        ? h('p', { class: 'quiet' }, t.nothingToday)
        : h(
            'ul',
            { class: 'agenda' },
            ...sorted.map((event) => {
              const start = Math.max(Number(event.start), today.getTime());
              const more = [lengthText(event, this.#page), event.location]
                .filter(Boolean)
                .join(', ');
              return h(
                'li',
                null,
                h(
                  'time',
                  null,
                  whole(event) ? t.allDay : clock(new Date(start))
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    class: `c-${hueOf(event.colour)}`,
                    'data-key': event.id,
                    click: () => this.#page.open('event', event.id),
                  },
                  event.title || t.noTitle,
                  more !== '' && h('small', null, more)
                )
              );
            })
          )
    );
  }
}
