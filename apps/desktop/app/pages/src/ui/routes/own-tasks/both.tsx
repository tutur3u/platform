import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Cloud, Laptop } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { cn } from '@tuturuuu/utils/format';
import { useEffect, useState } from 'react';
import { Loading } from '../../components/loading';
import { useI18n } from '../../i18n';
import { onChange } from '../../this-mac';
import {
  countsQuery,
  listsQuery,
  type Place,
  readTask,
  rowsQuery,
  type TaskRow,
  tasksKey,
} from './calls';
import { CompareTasks } from './compare-tasks';
import { grouped, showsDue } from './rows';
import { partOf } from './subtasks';
import { Row } from './task-row';
import { dueText, reasonOf } from './words';

/** The same row, and which of the two places keeps it. */
type Kept = TaskRow & { isHere: boolean };
const due = ({ end }: TaskRow) => end ?? Number.MAX_SAFE_INTEGER;
/** One order for both. */
export const together = (
  here: readonly TaskRow[],
  there: readonly TaskRow[]
): Kept[] =>
  [
    ...here.map((task) => ({ ...task, isHere: true })),
    ...there.map((task) => ({ ...task, isHere: false })),
  ].sort((a, b) => due(a) - due(b) || a.name.localeCompare(b.name));

/**
 * The open tasks of this Mac and of the personal workspace in one list. It moves
 * and copies nothing. It is a part of the page of the workspace, so all of it
 * goes on lock, on sign-out and when somebody else signs in.
 */
export function BothTasks({
  place,
  name,
  now,
  most,
  reviewDates,
  openId,
  isReadOnly,
  onOpen,
  onTick,
}: {
  place: Place;
  /** Of the workspace. */
  name: string;
  now: Date;
  /** So many are drawn at first. */
  most: number;
  reviewDates: boolean;
  openId: string | undefined;
  /** Whether the tasks of the workspace can't be ticked. */
  isReadOnly: boolean;
  onOpen: (id: string) => void;
  onTick: (task: TaskRow, done: boolean) => void;
}) {
  const { t, language } = useI18n();
  const client = useQueryClient();
  const [read, setRead] = useState<string | null>(null);
  const here = useQuery(rowsQuery(null, 'open'));
  const hereLists = useQuery(listsQuery(null)).data ?? [];
  const hereCounts = useQuery(countsQuery(null)).data;
  const there = useQuery(rowsQuery(place, 'open'));
  const thereLists = useQuery(listsQuery(place)).data ?? [];
  const counts = useQuery(countsQuery(place)).data;
  // The page itself only hears of what is new in the workspace.
  useEffect(
    () =>
      onChange(
        () => void client.invalidateQueries({ queryKey: [...tasksKey, null] })
      ),
    [client]
  );
  if (here.isPending || there.isPending) return <Loading />;
  // The app refuses this while it is locked, and then nothing older stays.
  const mine = here.isError ? [] : here.data;
  const theirs = there.data ?? [];
  const isCut =
    counts?.isPart === true ||
    (counts?.open ?? 0) > theirs.length ||
    (hereCounts?.open ?? 0) > mine.length;
  const listOf = ({ list, isHere }: Kept) =>
    (isHere ? hereLists : thereLists).find(({ id }) => id === list);
  const all = together(mine, theirs);
  let left = most;
  return (
    <div data-both="">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="mr-auto text-muted-foreground text-sm">
          {t('ownTasks.bothHint')}
        </p>
        <CompareTasks place={place} name={name} />
      </div>
      {here.isError && (
        <p role="alert" className="mb-4 text-sm">
          {t('ownTasks.bothNotHere')} {reasonOf(here.error, t)}
        </p>
      )}
      {there.isError && !there.data && (
        <p role="alert" className="mb-4 text-sm">
          {t('ownTasks.bothNotThere', { name })} {reasonOf(there.error, t)}
        </p>
      )}
      {all.length === 0 && !here.isError && !there.isError && (
        <p className="text-sm">{t('ownTasks.nothingToDo')}</p>
      )}
      {grouped(all, now, (task) => showsDue(listOf(task), reviewDates)).map(
        ([group, some]) => {
          const drawn = some.slice(0, left);
          left -= drawn.length;
          return (
            <section key={group} className="mb-6">
              <h2
                className={cn(
                  'mb-1 px-2 font-medium text-sm',
                  group === 'late' && 'text-destructive'
                )}
              >
                {t(`ownTasks.group.${group}`)}{' '}
                <span className="font-normal text-muted-foreground">
                  {isCut ? `${some.length}+` : some.length}
                </span>
              </h2>
              <ul>
                {drawn.map((task) => {
                  const { id, isHere } = task;
                  return (
                    // The same ID can be in both places.
                    <li key={`${isHere} ${id}`} data-here={isHere}>
                      <Row
                        task={task}
                        list={listOf(task)}
                        isOpen={isHere ? read === id : openId === id}
                        showsDue={showsDue(listOf(task), reviewDates)}
                        now={now}
                        fold={
                          <Mark
                            isHere={isHere}
                            words={isHere ? t('ownTasks.here') : name}
                          />
                        }
                        partOf={partOf(task, language) || undefined}
                        isReadOnly={isHere || isReadOnly}
                        onOpen={() => (isHere ? setRead(id) : onOpen(id))}
                        onTick={(done) => {
                          if (!isHere) onTick(task, done);
                        }}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        }
      )}
      {read !== null && (
        <MacTask id={read} now={now} onClose={() => setRead(null)} />
      )}
    </div>
  );
}

/** Where a task is kept. */
function Mark({ isHere, words }: { isHere: boolean; words: string }) {
  const Icon = isHere ? Laptop : Cloud;
  return (
    <span
      className={cn(
        'flex max-w-32 shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
        isHere && 'border-transparent bg-secondary text-secondary-foreground'
      )}
    >
      <Icon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">{words}</span>
    </span>
  );
}

/** Only to read. It is changed where it is kept. */
function MacTask({
  id,
  now,
  onClose,
}: {
  id: string;
  now: Date;
  onClose: () => void;
}) {
  const i18n = useI18n();
  const { t } = i18n;
  const { data, error } = useQuery({
    queryKey: [...tasksKey, null, 'both', id],
    gcTime: 0,
    queryFn: () => readTask(null, id),
  });
  const date = data ? dueText(data, i18n, now) : '';
  return (
    <Dialog open onOpenChange={(is) => !is && onClose()}>
      <DialogContent>
        <DialogTitle className="break-words">
          {data?.name ?? t('ownTasks.task')}
        </DialogTitle>
        <DialogDescription>{t('ownTasks.bothChange')}</DialogDescription>
        {error || data === null ? (
          <p role="alert" className="text-sm">
            {error ? reasonOf(error, t) : t('ownTasks.why.deleted')}
          </p>
        ) : !data ? (
          <Loading />
        ) : (
          <div className="max-h-80 space-y-3 overflow-y-auto text-sm">
            {date && (
              <p>
                {t('ownTasks.due')}: {date}
              </p>
            )}
            {data.description && (
              <p className="whitespace-pre-wrap break-words">
                {data.description}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
