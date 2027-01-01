import { ask, type ListedTask, type Page, read } from './api.ts';
import { button, h, icon, onEnter, redraw } from './dom.ts';
import type { Undo } from './undo.ts';

/** While somebody still types, nothing is asked. */
const WAIT_MS = 150;

/**
 * Asks for one of the tasks on this Mac, over the page. `id`: the task that it
 * goes above or below, or null for one that is still to come. Null: none.
 */
export function pickTask(
  page: Page,
  title: string,
  id: string | null,
  as: 'parent' | 'child'
): Promise<ListedTask | null> {
  const { t } = page;
  return new Promise((resolve) => {
    const before = document.activeElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** Only the last question counts when several are on their way. */
    let round = 0;
    let found: ListedTask[] = [];
    let rows: HTMLElement[] = [];
    /** The text that these rows belong to. */
    let shown: string | null = null;

    const end = (task: ListedTask | null) => {
      if (!dialog.isConnected) return;
      clearTimeout(timer);
      dialog.remove();
      if (before instanceof HTMLElement) before.focus();
      resolve(task);
    };
    const look = async () => {
      clearTimeout(timer);
      const typed = field.value;
      const mine = ++round;
      const answer = await ask('tasksFor', { id, as, typed });
      if (mine !== round) return;
      // Null: another search has begun since, here or in another window.
      if (answer.ok && !answer.value) return;
      found = answer.ok ? (answer.value as ListedTask[]) : [];
      shown = answer.ok ? typed : null;
      const none = answer.ok ? t.noTaskMatches : t.findFailed;
      const says = found.length === 0 ? none : '';
      if (said.textContent !== says) said.textContent = says;
      rows = found.map((task) =>
        h(
          'button',
          {
            type: 'button',
            'data-key': task.id,
            click: () => end(task),
            keydown: (event: KeyboardEvent) => step(event),
          },
          icon('tasks'),
          h(
            'span',
            { class: 'what' },
            h('b', null, task.name),
            task.parentName && h('small', null, t.partOf(task.parentName))
          )
        )
      );
      redraw(
        list,
        rows.length > 0 &&
          h('ul', { class: 'rows' }, ...rows.map((row) => h('li', null, row)))
      );
    };
    /** The arrows go from the field through the rows and back. */
    const step = (event: KeyboardEvent) => {
      const { key } = event;
      const by = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
      if (by === 0 || event.isComposing) return;
      event.preventDefault();
      const all = [field, ...rows];
      const at = all.indexOf(event.currentTarget as HTMLElement);
      all[at + by]?.focus();
    };
    /** Enter may come before the rows do. */
    const first = async () => {
      const typed = field.value;
      if (shown !== typed) await look();
      const [task] = found;
      if (task && shown === typed && field.value === typed) end(task);
    };
    const enter = onEnter(() => void first());
    const field = h('input', {
      type: 'text',
      placeholder: t.findTask,
      'aria-label': t.findTask,
      maxlength: 200,
      autocomplete: 'off',
      spellcheck: 'false',
      autofocus: true,
      input: () => {
        clearTimeout(timer);
        timer = setTimeout(() => void look(), WAIT_MS);
      },
      keydown: (event: KeyboardEvent) => {
        step(event);
        enter(event);
      },
    });
    const said = h('p', { class: 'quiet', role: 'status' });
    const list = h('div', { class: 'found' });
    const dialog = h(
      'dialog',
      {
        class: 'question pick',
        'aria-labelledby': 'pick-title',
        // Escape.
        close: () => end(null),
      },
      h('h2', { id: 'pick-title' }, title),
      h('div', { class: 'add find' }, icon('search') as Node, field),
      said,
      list,
      h(
        'div',
        { class: 'question-foot' },
        button(t.cancel, () => end(null), { kind: 'plain' })
      )
    );
    document.body.append(dialog);
    dialog.showModal();
    void look();
  });
}

type Named = Pick<ListedTask, 'id' | 'name'>;
type Placed = {
  isFirst: boolean;
  before: { parent: string; position: number } | null;
};

/** Puts a task below another one, or makes it a task of its own. */
export async function placeTask(
  page: Page,
  undo: Undo,
  task: Named,
  parent: Named | null,
  refresh: () => Promise<void>
): Promise<void> {
  const { t } = page;
  const { id, name } = task;
  const answer = await ask('putBelow', { id, parent: parent?.id ?? null });
  if (!answer.ok)
    undo.failed(
      answer.why,
      name,
      () => void placeTask(page, undo, task, parent, refresh)
    );
  else {
    const { isFirst, before } = answer.value as Placed;
    const text = parent ? t.nowPartOf(name, parent.name) : t.nowItsOwn(name);
    undo.show(isFirst ? `${text} ${t.noOlder}` : text, async () => {
      const back = await ask('putBelow', { id, parent: null, ...before });
      await refresh();
      // The one it was below may be gone since.
      if (!back.ok) undo.show(t.notUndone(name));
    });
  }
  await refresh();
}

/** What it is part of now. If that can't be read, what was known before. */
export const readParent = async (
  task: Pick<ListedTask, 'id' | 'parent' | 'parentName'>
): Promise<Pick<ListedTask, 'parent' | 'parentName'>> =>
  read('read', { kind: 'task', id: task.id }, task);
