import { useQuery } from '@tanstack/react-query';
import { Button } from '@tuturuuu/ui/button';
import {
  Command,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { Dialog, DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { useEffect, useState } from 'react';
import { textFor } from '../../../../../src/page/text';
import { useI18n } from '../../i18n';
import {
  type Choice,
  familyQuery,
  hasSubtasksQuery,
  type Place,
  tasksFor,
  tasksKey,
} from './calls';
import { reasonOf } from './words';

/** Said before the first subtask, and only then. Nothing is saved without the answer. */
export function BeforeFirst() {
  const { t } = useI18n();
  const { data, error } = useQuery(hasSubtasksQuery);
  if (data === undefined && error)
    return (
      <p role="alert" className="text-destructive text-sm">
        {reasonOf(error, t)}
      </p>
    );
  if (data !== false) return null;
  return (
    <p className="text-muted-foreground text-sm">
      {t('ownTasks.beforeFirst')}
    </p>
  );
}

/** While somebody still types, nothing is asked. */
const WAIT_MS = 150;

/** Asks for one of the open tasks on this Mac, over the page. */
export function TaskPicker({
  title,
  id,
  as,
  onPick,
  onClose,
}: {
  title: string;
  /** The task that it goes above or below. Null: one that is still to come. */
  id: string | null;
  as: 'parent' | 'child';
  onPick: (task: Choice) => void;
  onClose: () => void;
}) {
  const words = textFor(useI18n().language);
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(typed), WAIT_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const { data, error } = useQuery({
    queryKey: [...tasksKey, null, 'pick', id, as, asked],
    queryFn: () => tasksFor(id, as, asked),
  });
  // What a first subtask means has to be known before one can be chosen.
  const isKnown = useQuery(hasSubtasksQuery).data !== undefined;
  // Rows of an earlier word are gone, so Enter never takes one of those.
  const found = typed === asked ? data : undefined;
  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent aria-describedby={undefined} className="gap-3">
        <DialogTitle className="wrap-anywhere pr-6">{title}</DialogTitle>
        <Command label={title} shouldFilter={false} className="h-auto">
          <CommandInput
            value={typed}
            onValueChange={(next) => setTyped(next.slice(0, 200))}
            placeholder={words.findTask}
          />
          <CommandList>
            {found?.map((task) => (
              <CommandItem
                key={task.id}
                value={task.id}
                disabled={!isKnown}
                onSelect={() => onPick(task)}
              >
                <span className="min-w-0">
                  <span className="block truncate">{task.name}</span>
                  {task.parentName && (
                    <span className="block truncate text-muted-foreground text-xs">
                      {words.partOf(task.parentName)}
                    </span>
                  )}
                </span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
        <BeforeFirst />
        <p role="status" className="text-muted-foreground text-sm">
          {error
            ? words.findFailed
            : found?.length === 0
              ? words.noTaskMatches
              : ''}
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** Beside the fields of a new task: which task it is a part of. */
export function PartOf({
  place,
  parent,
  choose,
}: {
  place: Place;
  parent: string | null;
  choose: (parent: string | null) => void;
}) {
  const words = textFor(useI18n().language);
  const [isAsking, setAsking] = useState(false);
  const above = useQuery({
    ...familyQuery(place, parent ?? ''),
    enabled: place === null && parent !== null,
  }).data;
  // Subtasks are only on this Mac so far.
  if (place !== null) return null;
  return (
    <div className="flex min-w-0 items-center gap-1 sm:col-span-full">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="min-w-0"
        onClick={() => setAsking(true)}
      >
        <span className="truncate">
          {parent && above ? words.partOf(above.name) : words.partOfOther}
        </span>
      </Button>
      {parent && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => choose(null)}
        >
          {words.makeOwn}
        </Button>
      )}
      {isAsking && (
        <TaskPicker
          title={words.whichParentOfNew}
          id={null}
          as="parent"
          onPick={(task) => {
            setAsking(false);
            choose(task.id);
          }}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}
