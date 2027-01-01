import type { ListedTask, ListRow, Page } from './api.ts';
import { clock, daysBetween, hasDueTime, shortDate } from './dates.ts';
import { h, icon } from './dom.ts';
import { hueOf } from './hue.ts';
import { cue } from './sound.ts';

type RowOptions = {
  lists: ListRow[];
  chosen?: string | null;
  /** Said by who shows a row without its list. */
  showsDue?: boolean;
  /** False where it stands below its parent, or its parent is open. */
  showsParent?: boolean;
  /** Folds and unfolds its subtasks. */
  fold?: HTMLElement | null;
  open(id: string): void;
  tick(task: ListedTask, done: boolean): void;
};

/** A task that waits for a review shows its due date only if somebody wants it. */
export const showsDue = (list: ListRow | undefined, page: Page): boolean =>
  list?.status !== 'review' || page.choices()['tasks.reviewDates'] === 'yes';

export const isLate = (task: ListedTask, now: Date) =>
  task.end !== null && task.end < now.getTime();

function dueText(task: ListedTask, page: Page): string {
  const { t, language } = page;
  const now = page.now();
  if (task.completed !== null) {
    const at = new Date(task.completed);
    const ago = daysBetween(at, now);
    if (ago === 0) return t.today;
    return ago === 1 ? t.yesterday : shortDate(at, language, now);
  }
  if (task.end === null) return '';
  const at = new Date(task.end);
  if (daysBetween(now, at) !== 0) return shortDate(at, language, now);
  return hasDueTime(task.end) ? clock(at) : t.today;
}

/** One line with a box to tick. Home shows the same ones. */
export function taskRow(
  task: ListedTask,
  page: Page,
  { lists, chosen, open, tick, ...options }: RowOptions
): HTMLElement {
  const { t } = page;
  const list = lists.find(({ id }) => id === task.list);
  const done = task.completed !== null;
  const isShown = done || (options.showsDue ?? showsDue(list, page));
  const due = isShown ? dueText(task, page) : '';
  const { priority, parentName, subtasks = 0, subtasksDone = 0 } = task;
  const flag = priority && priority !== 'normal' && !done;
  const box = h('input', {
    type: 'checkbox',
    class: 'check',
    checked: done,
    'data-key': `box-${task.id}`,
    'aria-label': `${t.done}: ${task.name}`,
    change: () => {
      if (box.checked) cue(page, 'complete');
      tick(task, box.checked);
    },
  });
  return h(
    'li',
    {
      class: `task${chosen === task.id ? ' chosen' : ''}${done ? ' done' : ''}`,
    },
    box,
    h(
      'button',
      {
        type: 'button',
        class: 'name',
        'data-key': task.id,
        ...(chosen === task.id && { 'aria-expanded': 'true' }),
        click: () => open(task.id),
        keydown: (event: KeyboardEvent) => {
          const { fold } = options;
          const isOpen = fold?.getAttribute('aria-expanded') === 'true';
          if (!fold || event.key !== (isOpen ? 'ArrowLeft' : 'ArrowRight'))
            return;
          event.preventDefault();
          fold.click();
        },
      },
      task.name
    ),
    h(
      'span',
      { class: 'facts' },
      options.fold ??
        (subtasks > 0 &&
          h(
            'span',
            null,
            h('span', { class: 'unseen' }, `${t.subtasksOf(task.name)}: `),
            t.subtasksDone(subtasksDone, subtasks)
          )),
      parentName &&
        options.showsParent !== false &&
        h('span', { class: 'list parent' }, t.partOf(parentName)),
      flag &&
        h(
          'span',
          { class: priority === 'critical' ? 'urgent' : priority },
          icon('flag', true),
          t[priority]
        ),
      list &&
        h(
          'span',
          { class: 'list' },
          h('i', { class: `dot ${hueOf(list.colour)}` }),
          list.name
        ),
      due !== '' &&
        h('span', { class: !done && isLate(task, page.now()) && 'late' }, due)
    )
  );
}

/** The list a new task goes to when nobody names one. */
