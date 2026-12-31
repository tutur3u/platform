import { Plus } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { dueAt } from '../../../../../src/page/dates';
import { MOST } from '../../../../../src/page/room';
import { cue } from '../../../../../src/page/sound';
import { type Text, textFor } from '../../../../../src/page/text';
import type { HomeHere, HomeState } from '../../../../../src/shared/home';
import type { OwnAnswer } from '../../../../../src/shared/own-calls';
import { DateInput } from '../../components/date-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../components/single-line-select';
import { useI18n } from '../../i18n';
import { call, onClear, onSave } from '../../this-mac';
import { useAgain, useOpen } from './home-api';
import { Marked } from './section';

const PRIORITIES = ['critical', 'high', 'normal', 'low'] as const;
const NONE = 'none';
type Why = Extract<OwnAnswer, { ok: false }>['why'];

/** Why something was not saved, with what the person can do about it. */
export function whyNot(why: Why, t: Text): readonly [string, string] {
  if (why === 'keychain') return [t.failKey, t.failKeyText];
  if (why === 'disk-full') return [t.failDisk, t.failDiskText];
  if (why === 'full') return [t.failFull, t.failFullText];
  return [t.failOther, t.failOtherText];
}

type Fields = {
  name: string;
  due: string;
  priority: string;
  /** What the person chose. Empty: where a new task goes by itself. */
  list: string;
};
const EMPTY: Fields = { name: '', due: '', priority: '', list: '' };
const isEmpty = (fields: Fields) =>
  !fields.name && !fields.due && !fields.priority && !fields.list;

/** A new task that is being written. It outlives the card that it stands on. */
export type Draft = {
  fields: Fields;
  problem: Why | null;
  isBusy: boolean;
  field: RefObject<HTMLInputElement | null>;
  change(fields: Partial<Fields>): void;
  /** False if it is not saved. True as well if there is nothing to save. */
  add(isAsked?: boolean): Promise<boolean>;
  discard(): void;
  isOpen(): boolean;
};

const goesTo = ({ list }: Fields, { lists }: HomeHere): string | null =>
  (
    lists.find(({ id }) => id === list) ??
    lists.find(({ status }) => status !== 'done' && status !== 'closed') ??
    lists[0]
  )?.id ?? null;

export function useDraft(state: HomeState | null | undefined): Draft {
  const here = state?.here;
  const session = state?.layoutSession ?? '';
  const [fields, set] = useState(EMPTY);
  const [problem, setProblem] = useState<Why | null>(null);
  const [isBusy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const again = useAgain();
  /** What counts now, also for a call that began before the last change. */
  const now = useRef({ fields, here, session, isBusy: false });
  useLayoutEffect(() => {
    Object.assign(now.current, { here, session });
  });
  /** One id for one text, so a second try after a lost answer adds nothing. */
  const last = useRef({ sent: '', id: '' });
  const put = (next: Fields) => {
    now.current.fields = next;
    set(next);
  };
  const running = useRef<Promise<boolean>>(Promise.resolve(true));
  const add = (isAsked = false): Promise<boolean> => {
    // Whoever leaves meanwhile waits for it, and it is never sent twice.
    if (!now.current.isBusy) running.current = send(isAsked);
    return running.current;
  };
  const send = async (isAsked: boolean): Promise<boolean> => {
    const { fields: sent, here, session } = now.current;
    if (!sent.name.trim()) return true;
    // The app is locked just now. Say so, and keep the text.
    if (!here) return false;
    if (sent.name.length > MOST.taskName) return false;
    const task = {
      ...{ name: sent.name, description: '', list: goesTo(sent, here) },
      ...{ priority: sent.priority || null, start: null },
      ...{ end: dueAt(sent.due, ''), completed: null },
    };
    const text = JSON.stringify(task);
    if (last.current.sent !== text)
      last.current = { sent: text, id: crypto.randomUUID() };
    now.current.isBusy = true;
    setBusy(true);
    const answer = await call(
      'home.add',
      { session, id: last.current.id, fields: task },
      'unknown'
    );
    now.current.isBusy = false;
    setBusy(false);
    if (!answer.ok) {
      setProblem(answer.why);
      return false;
    }
    setProblem(null);
    last.current = { sent: '', id: '' };
    put(EMPTY);
    if (isAsked) cue({ choices: () => here.choices }, 'create');
    void again();
    return true;
  };
  const latest = useRef(add);
  useLayoutEffect(() => {
    latest.current = add;
  });
  useEffect(() => {
    const stop = onSave(() => latest.current());
    // A lock only hides it. Another person or place must not see it.
    const forget = onClear((reason) => {
      if (reason !== 'account') return;
      setProblem(null);
      last.current = { sent: '', id: '' };
      put(EMPTY);
    });
    // A restart that nobody asked for must not send an unfinished task.
    const wait = (event: Event) => {
      if (now.current.isBusy || !isEmpty(now.current.fields))
        event.preventDefault();
    };
    window.addEventListener('tuturuuu:before-update', wait);
    return () => {
      stop();
      forget();
      window.removeEventListener('tuturuuu:before-update', wait);
    };
  }, []);
  return {
    ...{ fields, problem, isBusy, field, add },
    change(next) {
      if (now.current.isBusy) return;
      setProblem(null);
      put({ ...now.current.fields, ...next });
    },
    discard() {
      if (now.current.isBusy) return;
      setProblem(null);
      put(EMPTY);
      field.current?.focus();
    },
    isOpen: () => now.current.isBusy || !isEmpty(now.current.fields),
  };
}

/** The field for a new task. Its other fields appear with the first letter. */
export function AddTask({
  here,
  draft,
}: {
  here: HomeHere | undefined;
  draft: Draft;
}) {
  const { language } = useI18n();
  const open = useOpen();
  const t = textFor(language);
  if (!here)
    // Tasks of an account are written in Tasks, until that has its own review.
    // So it is a plain button, and nothing that looks like a field to type in.
    return (
      <Button variant="secondary" onClick={() => open({ see: 'tasks' })}>
        <Plus aria-hidden="true" />
        {t.addTask}
      </Button>
    );
  const { fields, problem, isBusy, field, change, add, discard } = draft;
  const over = fields.name.length - MOST.taskName;
  const send = () => void add(true);
  const onKeyDown = (event: KeyboardEvent) => {
    // Not the Enter that ends a composed word, as in Telex.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    const needsCommand = here.choices['tasks.sendKey'] === 'cmd-enter';
    if (needsCommand && !event.metaKey && !event.ctrlKey) return;
    event.preventDefault();
    send();
  };
  const [title, body] = problem ? whyNot(problem, t) : [];
  return (
    <div className="space-y-2" data-add-task="">
      <div className="relative">
        <Plus
          aria-hidden="true"
          className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"
        />
        <Input
          ref={field}
          className="pl-9"
          aria-label={t.addTask}
          placeholder={t.addTask}
          autoComplete="off"
          value={fields.name}
          readOnly={isBusy}
          aria-invalid={over > 0 || undefined}
          onChange={(event) => change({ name: event.target.value })}
          onKeyDown={onKeyDown}
        />
      </div>
      {(draft.isOpen() || problem) && (
        <fieldset
          disabled={isBusy}
          className="flex min-w-0 flex-wrap items-center gap-2"
        >
          {here.lists.length > 0 && (
            <Select
              value={goesTo(fields, here) ?? ''}
              onValueChange={(list) => change({ list })}
            >
              <SelectTrigger aria-label={t.list} className="w-40 max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {here.lists.map(({ id, name }) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <DateInput
            className="w-40"
            aria-label={t.due}
            value={fields.due}
            onChange={(due) => change({ due })}
          />
          <Select
            value={fields.priority || NONE}
            onValueChange={(value) =>
              change({ priority: value === NONE ? '' : value })
            }
          >
            <SelectTrigger aria-label={t.priority} className="w-36 max-w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NONE}>{t.noPriority}</SelectItem>
              {PRIORITIES.map((one) => (
                <SelectItem key={one} value={one}>
                  {t[one]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            disabled={!fields.name.trim() || over > 0}
            onClick={send}
          >
            {t.add}
          </Button>
          <Button variant="ghost" onClick={discard}>
            {t.discard}
          </Button>
        </fieldset>
      )}
      {over > 0 && (
        <p role="status" className="text-pretty text-sm">
          <strong>{t.tooLong}</strong> {t.tooLongText(over)}
        </p>
      )}
      {title && body && (
        <div role="alert" className="space-y-2 text-pretty text-sm">
          <p>
            <strong>{title}.</strong> <Marked text={body} />
          </p>
          {problem !== 'keychain' && (
            <Button size="sm" variant="outline" onClick={send}>
              {t.tryAgain}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
