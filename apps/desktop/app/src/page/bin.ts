import {
  ask,
  type Page,
  read,
  type Screen,
  type TrashRow,
  type View,
} from './api.ts';
import { daysBetween, shortDate } from './dates.ts';
import { button, h, icon, iconButton, KIND_ICONS, redraw } from './dom.ts';
import type { Undo } from './undo.ts';

/** As many as the app sends at once. */
const MOST_ROWS = 2_000;
type PutBack = (row: TrashRow) => void;

/** What was deleted, each with a way back. */
export function trashRows(page: Page, rows: TrashRow[], putBack: PutBack) {
  const { t, language } = page;
  const now = page.now();
  const when = (at: Date) => {
    const ago = daysBetween(at, now);
    if (ago === 0) return t.deletedToday;
    if (ago === 1) return t.deletedYesterday;
    return t.deletedOn(shortDate(at, language, now));
  };
  const line = (row: TrashRow) => {
    const name = row.name || t.noTitle;
    return h(
      'li',
      { class: 'task' },
      icon(KIND_ICONS[row.kind] ?? 'file'),
      h('span', { class: 'name name-only' }, name),
      h(
        'span',
        { class: 'facts' },
        h('span', { class: 'list' }, when(new Date(row.deleted_at)))
      ),
      button(t.putBack, () => putBack(row), {
        'aria-label': `${t.putBack}: ${name}`,
        'data-key': row.id,
      })
    );
  };
  return [
    h('p', { class: 'quiet' }, rows.length > 0 ? t.trashKept : t.trashEmpty),
    rows.length > 0 &&
      h(
        'section',
        { class: 'group' },
        h('ul', { class: 'rows' }, ...rows.map(line))
      ),
    rows.length >= MOST_ROWS &&
      h('p', { class: 'quiet empty' }, t.more(MOST_ROWS)),
  ];
}

/**
 * Brings one back, and says so if what it belonged to stays behind. `done` is
 * for the screen, also when somebody had to try again.
 */
export async function putBack(
  page: Page,
  undo: Undo,
  row: TrashRow,
  done: () => Promise<void>
): Promise<void> {
  const { kind, id, name } = row;
  const answer = await ask('bringBack', { kind, id });
  if (!answer.ok) {
    const again = () => void putBack(page, undo, row, done);
    return undo.failed(answer.why, name, again);
  }
  const alone = Number(answer.value);
  if (kind === 'task' && alone > 0) undo.show(page.t.backAlone(name));
  if (kind === 'list' && alone > 0)
    undo.show(page.t.listBackAlone(name, alone));
  await done();
}

/**
 * The trash of this Mac, in front of the Calendar. Tasks has a page of its
 * own, which shows only tasks and lists: deleted events come back here.
 */
export class Bin implements View {
  readonly #page: Page;
  readonly #undo: Undo;
  readonly #changed: () => void;
  readonly #rows = h('div', null);
  readonly #top: HTMLElement;
  readonly #work: HTMLElement;
  #round = 0;

  constructor(page: Page, undo: Undo, from: Screen, changed: () => void) {
    this.#page = page;
    this.#undo = undo;
    this.#changed = changed;
    const { t } = page;
    this.#top = h(
      'header',
      { class: 'top' },
      iconButton(t[from], 'back', () => page.go(from), { 'data-key': 'back' }),
      h('h1', null, t.trash)
    );
    this.#work = h(
      'div',
      { class: 'work tasks' },
      h(
        'main',
        { class: 'content' },
        h('div', { class: 'scroll' }, this.#rows),
        undo.place('bin')
      )
    );
  }

  parts(): HTMLElement[] {
    return [this.#top, this.#work];
  }

  canUpdate(): boolean {
    return true;
  }

  async save(): Promise<boolean> {
    return true;
  }

  async refresh(): Promise<void> {
    const round = ++this.#round;
    const rows = await read<TrashRow[] | null>('trash', {}, null);
    // What cannot be read is not an empty trash.
    if (round !== this.#round || !rows) return;
    redraw(
      this.#rows,
      ...trashRows(this.#page, rows, (row) => void this.#putBack(row))
    );
  }

  async #putBack(row: TrashRow): Promise<void> {
    await putBack(this.#page, this.#undo, row, async () => {
      this.#changed();
      await this.refresh();
    });
  }
}
