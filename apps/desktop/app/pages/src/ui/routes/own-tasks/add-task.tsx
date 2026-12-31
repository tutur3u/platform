import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { type RefObject, useRef } from 'react';
import { DateInput } from '../../components/date-input';
import { useI18n } from '../../i18n';
import type { Draft } from './adder';
import type { Choices, List, Place } from './calls';
import { ListSelect, PrioritySelect } from './fields';
import { goesTo, type NewTaskState } from './new-task';
import { PartOf } from './task-picker';
import { tooMuch } from './task-saver';
import { reasonOf } from './words';

/** The field for a new task. Its other fields appear with the first letter. */
export function AddTask({
  place,
  lists,
  shown,
  sendKey,
  firstDay,
  state: { draft, failure, isAdding },
  field,
  onWrite,
  onAdd,
}: {
  place: Place;
  lists: readonly List[];
  /** The list that is shown. A new task goes there if nobody chooses another one. */
  shown?: string;
  sendKey?: Choices['tasks.sendKey'];
  firstDay?: Choices['calendar.firstDay'];
  /** The page keeps it, so that it is still there after a look at the trash. */
  state: NewTaskState;
  field: RefObject<HTMLInputElement | null>;
  /** `at` is the list that it goes to now. */
  onWrite: (part: Partial<Draft>, at?: string) => void;
  onAdd: () => Promise<unknown>;
}) {
  const { t } = useI18n();
  const form = useRef<HTMLFormElement>(null);
  const over = tooMuch('name', draft.name);
  const at = goesTo(draft, lists, shown);
  const change = (part: Partial<Draft>) => onWrite(part, at);
  async function add() {
    // The keyboard goes back to the field only if it had it, and nobody went elsewhere since.
    const hadFocus = document.activeElement === field.current;
    await onAdd();
    const { activeElement } = document;
    const isFree =
      activeElement === document.body ||
      !!form.current?.contains(activeElement);
    if (hadFocus && isFree) requestAnimationFrame(() => field.current?.focus());
  }
  return (
    <form
      ref={form}
      className="mb-6 rounded-lg border"
      onSubmit={(event) => {
        event.preventDefault();
        void add();
      }}
    >
      <div className="flex items-center gap-2 px-3">
        <Plus
          aria-hidden="true"
          className="size-4 shrink-0 text-muted-foreground"
        />
        <input
          ref={field}
          value={draft.name}
          readOnly={isAdding}
          aria-label={t('ownTasks.addTask')}
          placeholder={t('ownTasks.addTask')}
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={({ target }) => change({ name: target.value })}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            const isHeld = event.metaKey || event.ctrlKey;
            // Always stopped: a letter of Vietnamese may still be open, and the form would send by itself.
            event.preventDefault();
            if (event.nativeEvent.isComposing) return;
            if (sendKey === 'cmd-enter' && !isHeld) return;
            void add();
          }}
        />
      </div>
      {draft.name.trim() !== '' && (
        <div className="grid gap-2 border-t p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
          {lists.length > 0 && (
            <ListSelect
              lists={lists}
              value={at ?? ''}
              onChange={(next) => change({ list: next })}
            />
          )}
          <DateInput
            aria-label={t('ownTasks.due')}
            firstDay={firstDay}
            value={draft.due}
            onChange={(due) => change({ due })}
          />
          <PrioritySelect
            value={draft.priority}
            onChange={(priority) => change({ priority })}
          />
          <Button type="submit" disabled={isAdding || over > 0}>
            {t('ownTasks.add')}
          </Button>
          <PartOf
            place={place}
            parent={draft.parent}
            choose={(parent) => change({ parent })}
          />
        </div>
      )}
      {(over > 0 || failure !== undefined) && (
        <p role="alert" className="border-t p-3 text-destructive text-sm">
          {over > 0
            ? t('ownTasks.tooLong', { n: over })
            : `${t('ownTasks.notSaved')} ${reasonOf(failure, t)}`}
        </p>
      )}
    </form>
  );
}
