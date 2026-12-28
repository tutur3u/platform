import type { ListedTask, ListRow, Page } from './api.ts';
import { clock, daysBetween, hasDueTime, shortDate } from './dates.ts';
import { h, icon } from './dom.ts';
import { hueOf } from './panel.ts';

type RowOptions = {
  lists: ListRow[];
  chosen?: string | null;
  open(id: string): void;
  tick(task: ListedTask, done: boolean): void;
};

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
  { lists, chosen, open, tick }: RowOptions
): HTMLElement {
  const { t } = page;
  const list = lists.find(({ id }) => id === task.list);
  const done = task.completed !== null;
  const due = dueText(task, page);
  const { priority } = task;
  const flag = priority && priority !== 'normal' && !done;
  const box = h('input', {
    type: 'checkbox',
    class: 'check',
    checked: done,
    'data-key': `box-${task.id}`,
    'aria-label': `${t.done}: ${task.name}`,
    change: () => tick(task, box.checked),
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
      },
      task.name
    ),
    h(
      'span',
      { class: 'facts' },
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
