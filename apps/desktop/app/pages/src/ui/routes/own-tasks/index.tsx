import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useBlocker } from '@tanstack/react-router';
import { ListChecks } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { cn } from '@tuturuuu/utils/format';
import {
  type ReactNode,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { writeTimes } from '../../../../../src/page/dates';
import { textFor } from '../../../../../src/page/text';
import {
  byParent,
  onTop,
  waitingBelow,
} from '../../../../../src/page/family';
import { type Cue, cue } from '../../../../../src/page/sound';
import { useSide } from '../../app/side';
import { useEntryAddress } from '../../app/use-entry-address';
import { EmptyState } from '../../components/empty-state';
import { Loading } from '../../components/loading';
import { Page, PageTitle } from '../../components/page';
import { useI18n } from '../../i18n';
import type { Source } from '../../../../../src/shared/places/contract';
import { onChange, onSave } from '../../this-mac';
import { onceAtATime } from '../own-notes/once';
import { AddTask } from './add-task';
import { BothTasks } from './both';
import {
  bringBack,
  choicesQuery,
  countsQuery,
  hasSubtasksQuery,
  type Kind,
  listsQuery,
  MOST,
  MOST_UNFOLDED,
  type Place,
  readTask,
  remove,
  renew,
  rowsQuery,
  subtasksQuery,
  type Task,
  type TaskRow,
  activityKey,
  tasksKey,
  trashQuery,
} from './calls';
import { FleetBoard } from './fleet-board';
import { ListName } from './list-head';
import { NewTask } from './new-task';
import { firstDue, grouped, isFixed, isLate, showsDue } from './rows';
import { sideOf } from './side-list';
import { partOf, SubtaskFold, SubtaskList } from './subtasks';
import { type Begun, type OpenTask, TaskForm } from './task-form';
import { Row } from './task-row';
import { useTick } from './tick';
import { TrashList } from './trash-list';
import { reasonOf } from './words';
import { WorkspaceActions, WorkspaceTasks } from './workspace-tasks';

/** So that "Today" is still today after midnight. */
const MINUTE = 60_000;

/** The tasks of this Mac, signed in or not. */
export const OwnTasksView = () => <TasksView />;

/** The one page of Tasks, for this Mac or for a workspace. */
export function TasksView({
  workspace,
}: {
  /** `key` is its name in the questions of this page. */
  workspace?: { key: string; source: Source };
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const place: Place = workspace?.key ?? null;
  const source = workspace?.source;
  /** This version only shows what is in a workspace. */
  const isReadOnly = source !== undefined;
  /** A built-in view or a list ID. */
  const [at, setAt] = useState('open');
  const hasFleet = source?.place.isPersonal === true;
  const inFleet = hasFleet && at === 'fleet';
  const [isRenaming, setRenaming] = useState(false);
  /** The tasks of this Mac stand among those of the personal workspace. */
  const [isBoth, setBoth] = useState(false);
  const [fresh] = useState(() => new NewTask());
  const writing = useSyncExternalStore(fresh.follow, fresh.state);
  /** The one beside the list. `turn` makes a new form when it is read anew. */
  const [open, setOpen] = useState<{ task: Task; turn: number } | null>(null);
  const [now, setNow] = useState(() => new Date());
  const form = useRef<OpenTask>(null);
  const begun = useRef<Begun>(null);
  const field = useRef<HTMLInputElement>(null);
  const isNaming = useRef(false);
  /** Counts what was asked to open. Only the last one opens. */
  const asked = useRef(0);

  const most = useFirstRows(at);
  const choices = useQuery(choicesQuery).data;
  const refreshOnOpen = source ? { refetchOnMount: 'always' as const } : {};
  const lists = useQuery({ ...listsQuery(place), ...refreshOnOpen });
  const counts = useQuery({ ...countsQuery(place), ...refreshOnOpen }).data;
  const rows = useQuery({ ...rowsQuery(place, at === 'new' || inFleet ? 'open' : at), ...refreshOnOpen });
  const trash = useQuery(trashQuery(place, at === 'trash'));
  /** The tasks whose subtasks stand below them now. */
  const [unfolded, setUnfolded] = useState<readonly string[]>([]);
  const inside = useQuery({
    ...subtasksQuery(place, unfolded),
    placeholderData: keepPreviousData,
  }).data;
  useEffect(() => {
    if (choices) writeTimes(choices['calendar.hours'], language);
  }, [choices, language]);
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  const refresh = useMemo(
    () =>
      onceAtATime(async () => {
        setNow(new Date());
        renew(place);
        // An answer that is on its way may be older than the change.
        await client.cancelQueries({ queryKey: tasksKey });
        await client.invalidateQueries({ queryKey: tasksKey });
      }),
    [client, place]
  );
  /** For a click. A website that said no is only asked again after one. */
  const again = async () => {
    await source?.tryAgain();
    renew(place, true);
    await Promise.all([
      refresh(),
      inFleet && client.invalidateQueries(
        { queryKey: activityKey(place) }, { cancelRefetch: false }
      ),
    ]);
  };
  const play = (which: Cue) =>
    choices && cue({ choices: () => choices }, which);
  const failed = (error: unknown) => void toast.error(reasonOf(error, t));
  const cannotLeave = () =>
    void toast.error(t('ownTasks.notSaved'), {
      description: t('ownTasks.stay'),
    });

  const list = lists.data?.find(({ id }) => id === at);
  // The list was deleted, or belongs to another planner.
  useEffect(() => {
    if (lists.data && !list && !isFixed(at) && !inFleet) setAt('open');
  }, [lists.data, list, at, inFleet]);

  /** False: a name that isn't saved would be lost, so the page stays. */
  function mayMove() {
    if (!isNaming.current) return true;
    cannotLeave();
    return false;
  }
  function show(next: string, rename = false) {
    if (next !== at && !mayMove()) return;
    if (next === 'fleet' && hasFleet) drop();
    setRenaming(rename);
    setAt(next);
  }
  async function openTask(id: string) {
    asked.current += 1;
    const turn = asked.current;
    if (form.current?.id === id) return;
    if (form.current && !(await form.current.flush())) return cannotLeave();
    try {
      const task = await readTask(place, id);
      if (turn !== asked.current) return;
      // Something may have been written while this one was read.
      if (form.current && !(await form.current.flush())) return cannotLeave();
      if (turn !== asked.current) return;
      if (task) setOpen({ task, turn });
      else void refresh();
    } catch (error) {
      failed(error);
    }
  }
  /** What a search or another page names: a task, a list or the trash. */
  async function openEntry(id: string) {
    if (isFixed(id)) return show(id);
    const all = await client.ensureQueryData(listsQuery(place)).catch(() => []);
    if (all.some((one) => one.id === id)) show(id);
    else await openTask(id);
  }
  function drop() {
    asked.current += 1;
    const id = form.current?.id;
    setOpen(null);
    if (!id) return;
    // Back to where the person came from.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-task="${id}"]`)?.focus()
    );
  }
  async function close() {
    const turn = asked.current;
    if (form.current && !(await form.current.flush())) return cannotLeave();
    if (turn === asked.current) drop();
  }
  /** The changes were thrown away. What the app has is shown again. */
  async function readAgain(id: string) {
    asked.current += 1;
    const turn = asked.current;
    try {
      const task = await readTask(place, id);
      if (turn !== asked.current) return;
      if (task) setOpen({ task, turn });
      else drop();
      void refresh();
    } catch (error) {
      failed(error);
    }
  }
  const undo = (again: () => Promise<unknown>) => ({
    action: {
      label: t('app.undo'),
      onClick: () => void again().catch(failed).finally(refresh),
    },
  });
  async function putBack(kind: Kind, id: string) {
    const alone = await bringBack(place, kind, id);
    if (alone > 0)
      toast(
        t(alone === 1 ? 'ownTasks.aloneOne' : 'ownTasks.aloneMany', {
          n: alone,
        })
      );
  }
  async function removeOne(kind: Kind, id: string, name: string) {
    // What was typed last goes into the trash with it, so Undo brings all of it back.
    const one = form.current;
    if (one && !(await one.flush())) return cannotLeave();
    try {
      const tasks = await remove(place, kind, id);
      play('delete');
      // What went along: the tasks of a list, or the subtasks of a task.
      const [single, several] =
        kind === 'list'
          ? (['ownTasks.inTrashOne', 'ownTasks.inTrashMany'] as const)
          : (['ownTasks.inTrashSubOne', 'ownTasks.inTrashSubMany'] as const);
      const words =
        tasks === 0
          ? t('ownTasks.inTrash', { name })
          : t(tasks === 1 ? single : several, { name, n: tasks });
      toast(
        words,
        undo(() => putBack(kind, id))
      );
      await follow.current();
    } catch (error) {
      failed(error);
    }
    void refresh();
  }

  /** Changed elsewhere, such as brought back from the trash. What is being written is left alone. */
  const follow = useRef(async () => {});
  follow.current = async () => {
    const one = form.current;
    if (!one || one.isWaiting()) return;
    const task = await readTask(place, one.id).catch(() => undefined);
    if (task === undefined || form.current !== one || one.isWaiting()) return;
    if (task) one.follow(task);
    else drop();
  };
  // Also comes right after the app was unlocked, and often several times in a row.
  useEffect(() => {
    const again = onceAtATime(async () => {
      // A subtask that is still being written is nobody's news.
      await form.current?.flush(true, false);
      await Promise.all([refresh(), follow.current()]);
    });
    // A change in a workspace is never sent a second time by itself.
    return source
      ? source.onNews(() => void Promise.all([refresh(), follow.current()]))
      : onChange(() => void again());
  }, [refresh, source]);

  /** Adds the task that was begun, whatever is shown now. */
  const addNew = useRef(async () => true);
  addNew.current = () =>
    fresh.add({
      ...{ place, lists: lists.data, shown: list?.id },
      added({ isFirst }) {
        play('create');
        if (isFirst) {
          client.setQueryData(hasSubtasksQuery.queryKey, true);
          toast(t('ownTasks.olderVersions'));
        }
        void refresh();
      },
    });
  /** Whether the page can go. A task that was begun is added first, and a name of a list is never thrown away. */
  const mayGo = useCallback(async (again = false) => {
    const isSaved = (await form.current?.flush(again)) ?? true;
    if (!isSaved || isNaming.current) return false;
    return addNew.current();
  }, []);
  useBlocker({
    shouldBlockFn: async () => {
      if (await mayGo()) return false;
      toast.error(t('ownTasks.notSaved'), { description: t('ownTasks.stay') });
      return true;
    },
    enableBeforeUnload: () =>
      isNaming.current ||
      fresh.isWaiting ||
      form.current?.isWaiting() === true,
  });
  useEffect(() => onSave(() => mayGo(true)), [mayGo]);
  useEntryAddress('tasks', (id) => void openEntry(id));

  const begin = () => {
    if (at !== 'open' && isFixed(at)) show('open');
    requestAnimationFrame(() => field.current?.focus());
  };
  const fault = lists.error ? reasonOf(lists.error, t) : undefined;
  const side = useMemo(
    () => sideOf({ lists: lists.data, counts, at, fault, isReadOnly, hasFleet }, { t }),
    [lists.data, counts, at, fault, isReadOnly, hasFleet, t]
  );
  useSide(side, (event) => {
    if (event.is === 'open') return show(event.id);
    if (event.is === 'do')
      return event.action === 'again' ? void again() : begin();
    if (event.is !== 'menu' || isReadOnly) return;
    const one = lists.data?.find(({ id }) => id === event.id);
    if (!one) return;
    if (event.action === 'delete') void removeOne('list', one.id, one.name);
    if (event.action === 'rename') show(one.id, true);
  });

  const { tick, question } = useTick({ place, refresh, play });

  const setDirty = useCallback((is: boolean) => {
    isNaming.current = is;
  }, []);
  const showsDate = (task: TaskRow) =>
    showsDue(
      lists.data?.find(({ id }) => id === task.list),
      choices?.['tasks.reviewDates'] === 'yes'
    );
  const about = {
    ...{ place, tick, changed: () => void refresh() },
    open: (id: string) => void openTask(id),
  };
  const all = rows.data ?? [];
  const waits = byParent(all);
  const below = Map.groupBy(
    unfolded.length > 0 ? (inside ?? []) : [],
    ({ parent }) => parent ?? ''
  );
  for (const id of below.keys()) if (!unfolded.includes(id)) below.delete(id);
  const top = onTop(all, below);
  const dueOf = (task: TaskRow) => firstDue(task, waits, showsDate);
  const toggle = (id: string) =>
    setUnfolded((some) =>
      some.includes(id)
        ? some.filter((one) => one !== id)
        : [...some, id].slice(-MOST_UNFOLDED)
    );
  /** Its line and, folded out, its subtasks below it. */
  const line = (task: TaskRow, isInside = false): ReactNode => {
    const isOut = below.has(task.id);
    const late = waitingBelow(task.id, waits).filter(
      (one) => one.completed === null && showsDate(one) && isLate(one, now)
    );
    return (
      <li key={task.id}>
        <Row
          task={task}
          list={
            task.list === list?.id
              ? undefined
              : lists.data?.find(({ id }) => id === task.list)
          }
          isOpen={open?.task.id === task.id}
          showsDue={showsDate(task)}
          now={now}
          // Subtasks are only on this Mac so far.
          fold={
            source ? null : (
              <SubtaskFold
                task={task}
                isOut={isOut}
                late={isOut ? 0 : late.length}
                toggle={() => toggle(task.id)}
              />
            )
          }
          partOf={(!isInside && partOf(task, language)) || undefined}
          isReadOnly={isReadOnly}
          onOpen={() => void openTask(task.id)}
          onTick={(done) => void tick(task, done)}
        />
        {isOut && (
          <ul className="ml-6 border-l pl-2">
            {below.get(task.id)?.map((one) => line(one, true))}
          </ul>
        )}
      </li>
    );
  };
  let left = most;
  const draw = (some: readonly TaskRow[]) => {
    const drawn = some.slice(0, left);
    left -= drawn.length;
    return <ul>{drawn.map((task) => line(task))}</ul>;
  };
  const isNew = at === 'new';
  const shown = rows.data;
  const active = at === 'trash' ? trash : rows;
  /** The first tasks are here, and the others are on their way. */
  const isLoading = counts?.isLoading === true && !rows.isError;
  const last = source && !isLoading && active.data && ((!inFleet && active.isFetching) || active.isError)
    ? active.dataUpdatedAt : 0;
  const copy = textFor(language);
  /** The workspace has more than was read, so no number here is the whole one. */
  const isPart =
    !isNew &&
    (at === 'trash' ? trash.data : (list ?? counts))?.isPart === true;
  const heading = inFleet ? t('ownTasks.fleet') : list
    ? list.name
    : isNew
      ? t('ownTasks.newList')
      : t(
          at === 'done'
            ? 'ownTasks.done'
            : at === 'trash'
              ? 'ownTasks.trash'
              : 'ownTasks.open'
        );
  return (
    <div className="flex h-full min-h-0">
      <section
        data-keeps-scroll=""
        aria-label={heading}
        className={cn(
          'min-w-0 flex-1 overflow-y-auto',
          open && 'hidden md:block'
        )}
      >
        <Page className="mx-auto max-w-4xl pb-24 md:pb-24">
          <div className="mb-4 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
            <PageTitle>{heading}</PageTitle>
            <span className="mr-auto text-muted-foreground text-xs">
              {source ? source.place.name : t('ownTasks.here')}
            </span>
            {list && !isRenaming && !isReadOnly && (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setRenaming(true)}
                >
                  {t('ownTasks.rename')}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void removeOne('list', list.id, list.name)}
                >
                  {t('ownTasks.deleteList')}
                </Button>
              </>
            )}
            {source ? (
              <WorkspaceActions
                {...{ at, hasFleet, isBoth, show }}
                refreshing={rows.isFetching || trash.isFetching}
                refresh={() => void again()}
                toggleMac={() => setBoth(!isBoth)}
              />
            ) : <WorkspaceTasks />}
          </div>
          {isReadOnly && !inFleet && (
            <p className="mb-4 text-muted-foreground text-sm">
              {t('ownTasks.onlyShown')}
            </p>
          )}
          {!!last && <p role="status" className="mb-4 text-sm">
            {active.isError && copy.refreshFailed} {copy.lastRead} {new Date(last).toLocaleString(language)}
            {active.isError && <Button variant="outline" size="sm" onClick={() => void again()}>{copy.tryAgain}</Button>}
          </p>}
          {isLoading && at !== 'trash' ? (
            <Loading className="mb-4" srLabel={t('ownHome.loading')} />
          ) : (
            isPart && <p className="mb-4 text-sm">{t('ownTasks.partly')}</p>
          )}
          {(isNew || (list && isRenaming)) && (
            <ListName
              key={at}
              place={place}
              list={isNew ? undefined : list}
              count={lists.data?.length ?? 0}
              onDirty={setDirty}
              onSaved={(id) => {
                isNaming.current = false;
                void refresh().then(() => show(id));
              }}
              onCancel={() => {
                isNaming.current = false;
                show(isNew ? 'open' : at);
              }}
            />
          )}
          {!isReadOnly && (at === 'open' || list) && (
            <AddTask
              place={place}
              lists={lists.data ?? []}
              shown={list?.id}
              sendKey={choices?.['tasks.sendKey']}
              firstDay={choices?.['calendar.firstDay']}
              state={writing}
              field={field}
              onWrite={fresh.write.bind(fresh)}
              onAdd={() => addNew.current()}
            />
          )}
          {isNew ? null : at === 'trash' ? (
            trash.data ? (
              <TrashList
                rows={trash.data.rows}
                now={now}
                onPutBack={
                  isReadOnly
                    ? undefined
                    : (row) =>
                        void putBack(row.kind, row.id)
                          .catch(failed)
                          .finally(refresh)
                }
              />
            ) : trash.error ? (
              <Fault error={trash.error} again={() => void again()} />
            ) : (
              <Loading />
            )
          ) : isBoth && source && at === 'open' ? (
            <BothTasks
              {...{ place, now, most, isReadOnly }}
              name={source.place.name}
              reviewDates={choices?.['tasks.reviewDates'] === 'yes'}
              openId={open?.task.id}
              onOpen={about.open}
              onTick={(task, done) => void tick(task, done)}
            />
          ) : !shown ? (
            rows.error ? (
              <Fault error={rows.error} again={() => void again()} />
            ) : (
              <Loading />
            )
          ) : inFleet && workspace ? (
            <FleetBoard
              place={workspace.key} tasks={shown} lists={lists.data ?? []}
              at={rows.dataUpdatedAt} stale={rows.isError || isLoading || lists.isError}
              onOpen={about.open}
            />
          ) : shown.length === 0 ? (
            !isPart && (
              <EmptyState
                icon={ListChecks}
                title={t(
                  at === 'done'
                    ? 'ownTasks.nothingDone'
                    : 'ownTasks.nothingToDo'
                )}
                hint={t(
                  at === 'done'
                    ? 'ownTasks.nothingDoneHint'
                    : source
                      ? 'ownTasks.nothingThereHint'
                      : 'ownTasks.nothingToDoHint'
                )}
              />
            )
          ) : at === 'done' ? (
            draw(top)
          ) : (
            grouped(
              top,
              now,
              (task) => showsDate(task) || dueOf(task) !== null,
              dueOf
            ).map(([group, some]) => (
              <section key={group} className="mb-6">
                <h2
                  className={cn(
                    'mb-1 px-2 font-medium text-sm',
                    group === 'late' && 'text-destructive'
                  )}
                >
                  {t(`ownTasks.group.${group}`)}{' '}
                  <span className="font-normal text-muted-foreground">
                    {isPart ? `${some.length}+` : some.length}
                  </span>
                </h2>
                {draw(some)}
              </section>
            ))
          )}
          {!isNew && at !== 'trash' && (shown?.length ?? 0) >= MOST && (
            <p className="text-muted-foreground text-sm">
              {t('ownTasks.most', { n: MOST.toLocaleString(language) })}
            </p>
          )}
        </Page>
      </section>
      {open && (
        <TaskForm
          key={`${open.task.id} ${open.turn}`}
          ref={form}
          place={place}
          begun={begun}
          task={open.task}
          lists={lists.data ?? []}
          firstDay={choices?.['calendar.firstDay']}
          isReadOnly={isReadOnly}
          onSaved={() => void refresh()}
          onClose={() => void close()}
          onRemove={() =>
            void removeOne('task', open.task.id, open.task.name)
          }
          onDiscard={() => void readAgain(open.task.id)}
        >
          {!source && (
            <SubtaskList
              {...about}
              ref={begun}
              task={open.task}
              lists={lists.data}
              sendKey={choices?.['tasks.sendKey']}
              now={now}
              added={() => play('create')}
            />
          )}
        </TaskForm>
      )}
      {question}
    </div>
  );
}

/** So many rows fill the largest window. */
const FIRST_ROWS = 60;
/** What the person sees is drawn at once, and the rest right after it. */
function useFirstRows(shown: string): number {
  const [all, setAll] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => startTransition(() => setAll(shown)), 50);
    return () => clearTimeout(timer);
  }, [shown]);
  return all === shown ? Number.MAX_SAFE_INTEGER : FIRST_ROWS;
}

function Fault({ error, again }: { error: unknown; again: () => void }) {
  const { t } = useI18n();
  return (
    <div role="alert" className="space-y-3 text-sm">
      <p>{reasonOf(error, t)}</p>
      <Button size="sm" variant="outline" onClick={again}>
        {t('app.retry')}
      </Button>
    </div>
  );
}
