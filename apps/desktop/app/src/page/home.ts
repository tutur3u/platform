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
import { hueOf } from './panel.ts';
import { AddTask, taskRow } from './tasks.ts';
import type { Text } from './text.ts';
import type { Undo } from './undo.ts';

const SHOWN_TASKS = 5;

/** The one line below the greeting, or nothing. */
function noteOf(
  { note }: PageState,
  { t, language, now }: Page
): HTMLElement | null {
  if (!note) return null;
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

  constructor(page: Page, undo: Undo) {
    this.#page = page;
    this.#undo = undo;
    const { t } = page;
    this.#add = new AddTask(page, () => void this.refresh());
    this.#below = undo.place('home');
    this.#top = h(
      'header',
      { class: 'top' },
      h('strong', null, t.home),
      h('div', { class: 'right' }, iconButton(t.trash, 'trash', page.showTrash))
    );
    const newEvent = button(t.addNewEvent, page.newEvent, {
      kind: 'plain',
      name: 'plus',
    });
    const all = button(t.allOpen, () => page.go('tasks'), { kind: 'plain' });
    this.#columns = h(
      'div',
      { class: 'columns' },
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
      )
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
    return this.#add.canUpdate();
  }

  async save(): Promise<boolean> {
    const saved = await this.#add.add();
    // What could not be saved must be seen, not hidden behind the results.
    if (!saved) this.#find.clear();
    return saved;
  }

  setState(state: PageState): void {
    const note = noteOf(state, this.#page);
    this.#note.hidden = !note;
    this.#note.replaceChildren(...(note ? [note] : []));
  }

  async refresh(): Promise<void> {
    void this.#find.refresh();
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
    const [events, tasks, lists] = await Promise.all([
      read<ListedEvent[]>(
        'events',
        {
          from: today.getTime(),
          to: dayOf(now, 1).getTime(),
          first: isoDate(today),
          last: isoDate(today),
        },
        []
      ),
      read<ListedTask[]>('tasks', { show: 'open' }, []),
      read<ListRow[]>('lists', {}, []),
    ]);
    if (!current()) return;
    this.#drawAgenda(events, today);
    this.#add.update(lists, null);
    const tick = async (task: ListedTask, done: boolean) => {
      const { id, name } = task;
      const answer = await ask('done', { id, done });
      if (!answer.ok)
        this.#undo.failed(answer.why, name, () => void tick(task, done));
      else if (done)
        this.#undo.show(t.isDone(name), async () => {
          await ask('done', { id, done: false });
          await this.refresh();
        });
      await this.refresh();
    };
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
              tick: (one, done) => void tick(one, done),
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
