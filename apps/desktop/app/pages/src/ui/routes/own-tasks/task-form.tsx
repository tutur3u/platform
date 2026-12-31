import { Trash2, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Label } from '@tuturuuu/ui/label';
import { Textarea } from '@tuturuuu/ui/textarea';
import {
  type ReactNode,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { Ref, RefObject } from 'react';
import {
  dueAt,
  fieldTime,
  fromFields,
  hasDueTime,
  hasStartTime,
  isoDate,
} from '../../../../../src/page/dates';
import { DateInput, TimeInput } from '../../components/date-input';
import { useI18n } from '../../i18n';
import {
  type Choices,
  changeTask,
  type List,
  type Place,
  type Task,
} from './calls';
import { ListSelect, PrioritySelect } from './fields';
import { type SaverState, TaskSaver, tooMuch } from './task-saver';
import { reasonOf } from './words';

/** What the page asks of the open task. */
export interface OpenTask {
  id: string;
  /**
   * Saves all that waits. False if something is left; the form says what.
   * `isLeaving`: adds a subtask that was only begun as well.
   */
  flush(again?: boolean, isLeaving?: boolean): Promise<boolean>;
  /** Something is written that isn't saved yet. */
  isWaiting(): boolean;
  /** Takes the task as it was read again, unless something waits here. */
  follow(task: Task): void;
}

/** A subtask that is being written in the open task. */
export type Begun = Pick<OpenTask, 'isWaiting'> & {
  /** Adds it. False if it is still not there; its field says why. */
  add(): Promise<boolean>;
};

const dayIn = (at: number | null) => (at === null ? '' : isoDate(new Date(at)));
const timeIn = (at: number | null, has: (at: number) => boolean) =>
  at !== null && has(at) ? fieldTime(new Date(at)) : '';

/** A day with a time beside it. The time is empty for a whole day. */
function When({
  name,
  at,
  firstDay,
  has,
  toMoment,
  onChange,
}: {
  name: string;
  at: number | null;
  firstDay?: Choices['calendar.firstDay'];
  has: (at: number) => boolean;
  toMoment: (day: string, time: string) => number | null;
  onChange: (at: number | null) => void;
}) {
  const { t } = useI18n();
  const [day, time] = [dayIn(at), timeIn(at, has)];
  const change = (nextDay: string, nextTime: string) => {
    const next = nextDay ? toMoment(nextDay, nextTime) : null;
    if (next !== at) onChange(next);
  };
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium text-sm">{name}</legend>
      <div className="flex gap-2">
        <DateInput
          aria-label={t('ownTasks.date', { what: name })}
          max="9999-12-30"
          firstDay={firstDay}
          value={day}
          onChange={(next) => change(next, time)}
        />
        <TimeInput
          aria-label={t('ownTasks.time', { what: name })}
          className="w-24 shrink-0"
          disabled={!day}
          value={time}
          onChange={(next) => change(day, next)}
        />
      </div>
    </fieldset>
  );
}

function TooLong({ over }: { over: number }) {
  const { t } = useI18n();
  if (over === 0) return null;
  return (
    <p role="alert" className="text-destructive text-sm">
      {t('ownTasks.tooLong', { n: over })}
    </p>
  );
}

/** One task, open beside the list. Everything saves by itself. */
export function TaskForm({
  ref,
  place,
  task,
  lists,
  firstDay,
  isReadOnly = false,
  children,
  begun,
  onSaved,
  onClose,
  onRemove,
  onDiscard,
}: {
  ref: Ref<OpenTask>;
  place: Place;
  /** As it was read when it was opened. The page gives another key for another task. */
  task: Task;
  lists: readonly List[];
  firstDay?: Choices['calendar.firstDay'];
  /** It can be read and copied, and nothing in it changes. */
  isReadOnly?: boolean;
  /** Its subtasks. */
  children?: ReactNode;
  /** What is written there and not added yet. */
  begun?: RefObject<Begun | null>;
  onSaved: () => void;
  onClose: () => void;
  onRemove: () => void;
  /** The changes are not wanted, so the page reads the task again. */
  onDiscard: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const title = useRef<HTMLTextAreaElement>(null);
  const [state, setState] = useState<SaverState>({
    waits: false,
    saving: false,
  });
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const [saver] = useState(
    () =>
      new TaskSaver(
        task,
        async (fields) => {
          const kept = await changeTask(place, task.id, fields);
          saved.current();
          return kept;
        },
        setState
      )
  );
  const [fields, setFields] = useState(saver.fields);
  /** What was written last and can be a name. An empty field goes back to it. */
  const name = useRef(task.name);
  const write = (part: Partial<typeof fields>, isTyping = false) => {
    saver.write(part, isTyping);
    setFields(saver.fields);
  };
  useImperativeHandle(
    ref,
    () => ({
      id: task.id,
      async flush(again, isLeaving = true) {
        const isSaved = await saver.flush(again);
        const isAdded = !isLeaving || ((await begun?.current?.add()) ?? true);
        return isSaved && isAdded;
      },
      isWaiting: () =>
        saver.state.waits ||
        saver.state.saving ||
        begun?.current?.isWaiting() === true,
      follow(newer) {
        if (!saver.follow(newer)) return;
        name.current = newer.name;
        setFields(saver.fields);
      },
    }),
    [saver, task.id, begun]
  );
  useEffect(() => title.current?.focus(), []);
  // What is still waiting when the page goes is sent. The page has asked before, so nothing is lost here.
  useEffect(() => () => void saver.flush(), [saver]);
  const over = {
    name: tooMuch('name', fields.name),
    description: tooMuch('description', fields.description),
  };
  const isLong = over.name > 0 || over.description > 0;
  const isStuck = state.failure !== undefined || isLong;
  return (
    <aside
      aria-label={t('ownTasks.task')}
      className="flex w-full shrink-0 flex-col border-l bg-background md:w-96"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        // An open list or calendar takes the first Escape for itself.
        if (event.defaultPrevented) return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="flex min-h-12 items-center gap-1 px-4">
        <h2 className="mr-auto font-semibold text-sm">{t('ownTasks.task')}</h2>
        <span role="status" className="text-muted-foreground text-xs">
          {isStuck || isReadOnly
            ? ''
            : t(
                state.waits || state.saving
                  ? 'ownTasks.saving'
                  : 'ownTasks.saved'
              )}
        </span>
        {!isReadOnly && (
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label={t('ownTasks.delete')}
            title={t('ownTasks.delete')}
            onClick={onRemove}
          >
            <Trash2 aria-hidden="true" className="size-4" />
          </Button>
        )}
        <Button
          size="icon"
          variant="ghost"
          className="size-8"
          aria-label={t('ownTasks.close')}
          title={t('ownTasks.close')}
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-4" />
        </Button>
      </div>
      <div className="flex-1 space-y-5 overflow-y-auto px-4 pb-8">
        {isStuck && (
          <div
            role="alert"
            className="space-y-2 rounded-lg border border-destructive/50 p-3 text-sm"
          >
            <p>
              <strong>{t('ownTasks.notSaved')}</strong>{' '}
              {state.failure !== undefined && reasonOf(state.failure, t)}
            </p>
            <div className="flex flex-wrap gap-2">
              {state.failure !== undefined && (
                <Button size="sm" onClick={() => void saver.flush(true)}>
                  {t('app.retry')}
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void saver.stop().then(onDiscard)}
              >
                {t('ownTasks.throwAway')}
              </Button>
            </div>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor={`${id}name`}>{t('ownTasks.name')}</Label>
          <Textarea
            ref={title}
            id={`${id}name`}
            rows={1}
            className="field-sizing-content min-h-9 resize-none font-medium"
            placeholder={t('ownTasks.nameHint')}
            value={fields.name}
            readOnly={isReadOnly}
            onChange={({ target }) => {
              const line = target.value.replace(/\s*\n\s*/g, ' ');
              if (line.trim()) name.current = line;
              write({ name: line }, true);
            }}
            onBlur={() => {
              // A task needs a name, so an empty field gets the last one back.
              if (!saver.fields.name.trim()) write({ name: name.current });
              else void saver.flush();
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
          />
          <TooLong over={over.name} />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}text`}>{t('ownTasks.description')}</Label>
          <Textarea
            id={`${id}text`}
            className="field-sizing-content min-h-24"
            placeholder={t('ownTasks.descriptionHint')}
            value={fields.description}
            readOnly={isReadOnly}
            onChange={({ target }) =>
              write({ description: target.value }, true)
            }
            onBlur={() => void saver.flush()}
          />
          <TooLong over={over.description} />
        </div>
        {children}
        <fieldset disabled={isReadOnly} className="min-w-0 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor={`${id}list`}>{t('ownTasks.list')}</Label>
              <ListSelect
                id={`${id}list`}
                lists={lists}
                value={fields.list}
                onChange={(list) => write({ list })}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}priority`}>{t('ownTasks.priority')}</Label>
              <PrioritySelect
                id={`${id}priority`}
                value={fields.priority}
                onChange={(priority) => write({ priority })}
              />
            </div>
          </div>
          <When
            firstDay={firstDay}
            name={t('ownTasks.start')}
            at={fields.start}
            has={hasStartTime}
            toMoment={(day, time) => fromFields(day, time)?.getTime() ?? null}
            onChange={(start) => write({ start })}
          />
          <When
            firstDay={firstDay}
            name={t('ownTasks.due')}
            at={fields.end}
            has={hasDueTime}
            toMoment={dueAt}
            onChange={(end) => write({ end })}
          />
        </fieldset>
      </div>
    </aside>
  );
}
