import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import {
  type Ref,
  useId,
  useImperativeHandle,
  useState,
  useSyncExternalStore,
} from 'react';
import type { Language } from '../../../../../src/page/dates';
import { textFor } from '../../../../../src/page/text';
import { useI18n } from '../../i18n';
import {
  type Choices,
  type Family,
  familyQuery,
  hasSubtasksQuery,
  type List,
  type Named,
  type Place,
  putBelow,
  type Spot,
  subtasksQuery,
  type Task,
  type TaskRow,
} from './calls';
import { NewTask } from './new-task';
import type { Begun } from './task-form';
import { BeforeFirst, TaskPicker } from './task-picker';
import { Row } from './task-row';
import { tooMuch } from './task-saver';
import type { Ticked } from './tick';
import { reasonOf } from './words';

/** Nothing for a task of its own. */
export const partOf = (
  { parent, parentName }: Family,
  language: Language
): string =>
  parent && parentName ? textFor(language).partOf(parentName) : '';

/** In a row: how many of its subtasks are done, and a way to fold them out. */
export function SubtaskFold({
  task,
  isOut,
  late,
  toggle,
}: {
  task: TaskRow;
  isOut: boolean;
  /** How many that are folded in are late. */
  late: number;
  toggle: () => void;
}) {
  const words = textFor(useI18n().language);
  const { subtasks = 0, subtasksDone = 0 } = task;
  if (subtasks === 0) return null;
  const count = words.subtasksDone(subtasksDone, subtasks);
  const more = late > 0 ? `, ${words.someLate(late)}` : '';
  return (
    <button
      type="button"
      aria-expanded={isOut}
      aria-label={`${words.subtasksOf(task.name)}: ${count}${more}`}
      className="flex shrink-0 items-center gap-1 rounded px-1.5 py-1 text-muted-foreground text-xs hover:bg-accent"
      onClick={toggle}
    >
      <ChevronRight
        aria-hidden="true"
        className={cn('size-3.5', isOut && 'rotate-90')}
      />
      {count}
      {late > 0 && (
        <span className="text-destructive">{words.someLate(late)}</span>
      )}
    </button>
  );
}

/** In the open task: what it is a part of, its subtasks, and a field for one more. */
export function SubtaskList({
  ref,
  place,
  task,
  lists,
  sendKey,
  now,
  changed,
  open,
  tick,
  added,
}: {
  /** The page adds what was begun before it leaves the task. */
  ref: Ref<Begun>;
  place: Place;
  task: Task;
  /** Undefined: nobody knows them now, such as while the app is locked. */
  lists: readonly List[] | undefined;
  sendKey?: Choices['tasks.sendKey'];
  now: Date;
  /** Reads the page again after something was changed. */
  changed: () => void;
  /** Opens another task beside the list. */
  open: (id: string) => void;
  /** Ticks a task off or opens it again, with the page's own Undo. */
  tick: (task: Ticked, done: boolean) => void;
  added: () => void;
}) {
  const { t, language } = useI18n();
  const words = textFor(language);
  const id = useId();
  const [fresh] = useState(() => new NewTask());
  const { draft, failure, isAdding } = useSyncExternalStore(
    fresh.follow,
    fresh.state
  );
  const [picks, setPicks] = useState<'parent' | 'child' | null>(null);
  const rows = useQuery(subtasksQuery(place, [task.id]));
  const family = useQuery(familyQuery(place, task.id)).data;
  const some = rows.data ?? [];
  const done = some.filter(({ completed }) => completed !== null).length;
  const over = tooMuch('name', draft.name);
  const client = useQueryClient();
  const first = useQuery({ ...hasSubtasksQuery, enabled: place === null });
  const hasSome = () => client.setQueryData(hasSubtasksQuery.queryKey, true);

  const add = async () => {
    // What a first subtask means has to be on the page before one is added.
    if (place === null && first.data === undefined && draft.name.trim()) {
      if (first.error) void first.refetch();
      return false;
    }
    return fresh.add({
      ...{ place, lists },
      added({ isFirst }) {
        if (place === null) hasSome();
        added();
        if (isFirst) toast(t('ownTasks.olderVersions'));
        changed();
      },
    });
  };
  useImperativeHandle(ref, () => ({ add, isWaiting: () => fresh.isWaiting }));

  const back = async (one: Named, before: Spot | null) => {
    try {
      await putBelow(one.id, before ?? { parent: null });
    } catch {
      // The one it was below may be gone since.
      toast.error(words.notUndone(one.name));
    }
    changed();
  };
  /** Puts a task below another one, or makes it a task of its own. */
  const move = async (one: Named, parent: Named | null) => {
    setPicks(null);
    try {
      const { before, isFirst } = await putBelow(one.id, {
        parent: parent?.id ?? null,
      });
      if (parent) hasSome();
      const said = parent
        ? words.nowPartOf(one.name, parent.name)
        : words.nowItsOwn(one.name);
      toast(isFirst ? `${said} ${words.noOlder}` : said, {
        action: {
          label: t('app.undo'),
          onClick: () => void back(one, before),
        },
      });
    } catch (error) {
      toast.error(reasonOf(error, t));
    }
    changed();
  };
  const above = family?.parent;
  return (
    <section aria-labelledby={`${id}subtasks`} className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {above && (
          <Button
            size="sm"
            variant="ghost"
            className="max-w-full"
            onClick={() => open(above)}
          >
            <span className="truncate">{partOf(family ?? {}, language)}</span>
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setPicks('parent')}>
          {words.putBelow}
        </Button>
        {above && (
          <Button size="sm" variant="ghost" onClick={() => void move(task, null)}>
            {words.makeOwn}
          </Button>
        )}
      </div>
      <h3 id={`${id}subtasks`} className="font-medium text-sm">
        {words.subtasks}{' '}
        {some.length > 0 && (
          <span className="font-normal text-muted-foreground">
            {words.subtasksDone(done, some.length)}
          </span>
        )}
      </h3>
      {rows.error && (
        <p role="alert" className="text-destructive text-sm">
          {reasonOf(rows.error, t)}
        </p>
      )}
      <ul>
        {some.map((one) => (
          <li key={one.id}>
            <Row
              task={one}
              // The list of the task itself is there already.
              list={
                one.list === task.list
                  ? undefined
                  : lists?.find((list) => list.id === one.list)
              }
              isOpen={false}
              showsDue
              now={now}
              onOpen={() => open(one.id)}
              onTick={(is) => tick(one, is)}
            />
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 rounded-md border px-2">
        <Plus
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          value={draft.name}
          readOnly={isAdding}
          aria-label={words.addSubtask}
          placeholder={words.addSubtask}
          className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={({ target }) =>
            fresh.write({ name: target.value, parent: task.id })
          }
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (sendKey === 'cmd-enter' && !event.metaKey && !event.ctrlKey)
              return;
            void add();
          }}
        />
        {draft.name.trim() !== '' && (
          <Button
            size="sm"
            variant="ghost"
            disabled={isAdding || over > 0}
            onClick={() => void add()}
          >
            {t('ownTasks.add')}
          </Button>
        )}
      </div>
      {place === null && draft.name.trim() !== '' && <BeforeFirst />}
      {(over > 0 || failure !== undefined) && (
        <p role="alert" className="text-destructive text-sm">
          {over > 0
            ? t('ownTasks.tooLong', { n: over })
            : `${t('ownTasks.notSaved')} ${reasonOf(failure, t)}`}
        </p>
      )}
      <Button size="sm" variant="ghost" onClick={() => setPicks('child')}>
        {words.addExisting}
      </Button>
      {picks && (
        <TaskPicker
          title={
            picks === 'parent'
              ? words.whichParent(task.name)
              : words.whichChild(task.name)
          }
          id={task.id}
          as={picks}
          onPick={(one) =>
            void (picks === 'parent' ? move(task, one) : move(one, task))
          }
          onClose={() => setPicks(null)}
        />
      )}
    </section>
  );
}
