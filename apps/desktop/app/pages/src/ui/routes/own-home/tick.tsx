import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cue } from '../../../../../src/page/sound';
import { textFor } from '../../../../../src/page/text';
import type { HomeHere, HomeTask } from '../../../../../src/shared/home';
import type { OwnAnswer } from '../../../../../src/shared/own-calls';
import { useI18n } from '../../i18n';
import { call } from '../../this-mac';
import { whyNot } from './add-task';
import { useAgain } from './home-api';
import { Marked } from './section';

const UNDO_MS = 8_000;

type Ticked = Pick<HomeTask, 'name' | 'subtasks'> & { key: string };
/** What becomes of the subtasks that are still to do. */
type Question = { task: Ticked; open: number };

/**
 * Ticks a task of this Mac, with a way back. If something below it is still to
 * do, the person says first what becomes of that, as in Tasks.
 */
export function useTick(
  here: HomeHere | undefined,
  session: string
): {
  busy: ReadonlySet<string>;
  tick(task: Ticked): void;
  question: ReactNode;
} {
  const { t: say, language } = useI18n();
  const again = useAgain();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [asked, ask] = useState<Question | null>(null);
  const t = textFor(language);
  /** The names in these messages go with the page, as after a lock. */
  const said = useRef({ isOver: false, ids: new Set<string | number>() });
  useEffect(() => {
    const mine = said.current;
    mine.isOver = false;
    return () => {
      mine.isOver = true;
      for (const id of mine.ids) toast.dismiss(id);
      mine.ids.clear();
    };
  }, []);
  const failed = (
    { why }: Extract<OwnAnswer, { ok: false }>,
    { name }: Ticked,
    retry: () => void,
    [title, body] = whyNot(why, t)
  ) => {
    const id = toast.error(`${title}: ${name}`, {
      description: <Marked text={body} />,
      duration: Number.POSITIVE_INFINITY,
      action: { label: t.tryAgain, onClick: retry },
    });
    said.current.ids.add(id);
  };
  /** Shows the task as busy meanwhile. Null if the page is gone by then. */
  const run = async (
    { key }: Ticked,
    name: string,
    value: object
  ): Promise<OwnAnswer | null> => {
    setBusy((all) => new Set(all).add(key));
    const answer = await call(name, { session, id: key, ...value }, 'unknown');
    return said.current.isOver ? null : answer;
  };
  const over = ({ key }: Ticked) =>
    setBusy((all) => new Set([...all].filter((one) => one !== key)));

  const undo = async (task: Ticked, name: string, value: object) => {
    const answer = await run(task, name, value);
    if (!answer) return;
    if (!answer.ok) failed(answer, task, () => void undo(task, name, value));
    await again();
    over(task);
  };
  const finish = async (task: Ticked, open = 0): Promise<void> => {
    ask(null);
    if (!here) return;
    cue({ choices: () => here.choices }, 'complete');
    const answer = await (open > 0
      ? run(task, 'home.finish', {})
      : run(task, 'home.done', { done: true }));
    if (!answer) return;
    if (!answer.ok) failed(answer, task, () => void finish(task, open));
    else {
      const { name } = task;
      const { at } = (answer.value ?? {}) as { at?: number };
      const all = open === 1 ? 'ownHome.finishedOne' : 'ownHome.finished';
      const id = toast(open > 0 ? say(all, { name, n: open }) : t.isDone(name), {
        duration: UNDO_MS,
        action: {
          label: t.undo,
          onClick: () =>
            void (open > 0
              ? undo(task, 'home.reopen', { at })
              : undo(task, 'home.done', { done: false })),
        },
      });
      said.current.ids.add(id);
    }
    await again();
    over(task);
  };
  const tick = async (task: Ticked): Promise<void> => {
    if (!here) return;
    const { subtasks } = task;
    if (!subtasks) return finish(task);
    const answer = await run(task, 'home.below', {});
    if (!answer) return;
    over(task);
    // Never finish it without the question if nobody can say what is below.
    if (!answer.ok)
      return failed(answer, task, () => void tick(task), [
        say('ownHome.belowFailed'),
        say('ownHome.belowFailedText'),
      ]);
    const open = Number(answer.value);
    if (open > 0) ask({ task, open });
    else await finish(task);
  };

  const question = asked && (
    <AlertDialog open onOpenChange={(isOpen) => !isOpen && ask(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {say('ownHome.finishTitle', { name: asked.task.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {asked.open === 1
              ? say('ownHome.finishTextOne')
              : say('ownHome.finishText', { n: asked.open })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
          <Button variant="outline" onClick={() => void finish(asked.task)}>
            {say('ownHome.finishOne')}
          </Button>
          <Button onClick={() => void finish(asked.task, asked.open)}>
            {say('ownHome.finishAll')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { busy, tick: (task) => void tick(task), question };
}
