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
import { type ReactNode, useState } from 'react';
import type { Cue } from '../../../../../src/page/sound';
import { useI18n } from '../../i18n';
import {
  finishAll,
  type Named,
  openAgain,
  openBelow,
  type Place,
  setDone,
  type TaskRow,
} from './calls';
import { reasonOf } from './words';

export type Ticked = Named & Pick<TaskRow, 'subtasks'>;

/**
 * Ticks a task, or takes the tick away, with a way back. If something below it
 * is still to do, the person says first what becomes of that.
 */
export function useTick({
  place,
  refresh,
  play,
}: {
  place: Place;
  refresh: () => Promise<unknown>;
  play: (cue: Cue) => void;
}): { tick(task: Ticked, done: boolean): Promise<void>; question: ReactNode } {
  const { t } = useI18n();
  const [asked, ask] = useState<{ task: Ticked; open: number } | null>(null);
  const failed = (error: unknown) => void toast.error(reasonOf(error, t));
  const undo = (again: () => Promise<unknown>) => ({
    action: {
      label: t('app.undo'),
      onClick: () => void again().catch(failed).finally(refresh),
    },
  });
  /** `open`: how many below it are finished with it. */
  async function finish({ id, name }: Ticked, open = 0) {
    ask(null);
    play('complete');
    try {
      if (open > 0) {
        const { at } = await finishAll(place, id);
        toast(
          t(open === 1 ? 'ownHome.finishedOne' : 'ownHome.finished', {
            name,
            n: open,
          }),
          undo(() => openAgain(place, id, at))
        );
      } else {
        await setDone(place, id, true);
        toast(
          t('ownTasks.isDone', { name }),
          undo(() => setDone(place, id, false))
        );
      }
    } catch (error) {
      failed(error);
    }
    void refresh();
  }
  async function tick(task: Ticked, done: boolean) {
    try {
      if (done) {
        // If nobody can say what is below, it isn't finished either.
        const open = task.subtasks ? await openBelow(place, task.id) : 0;
        if (open > 0) return ask({ task, open });
        return await finish(task);
      }
      await setDone(place, task.id, false);
    } catch (error) {
      failed(error);
    }
    void refresh();
  }
  const question = asked && (
    <AlertDialog open onOpenChange={(isOpen) => !isOpen && ask(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">
            {t('ownHome.finishTitle', { name: asked.task.name })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {asked.open === 1
              ? t('ownHome.finishTextOne')
              : t('ownHome.finishText', { n: asked.open })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('ownTasks.cancel')}</AlertDialogCancel>
          <Button variant="outline" onClick={() => void finish(asked.task)}>
            {t('ownHome.finishOne')}
          </Button>
          <Button onClick={() => void finish(asked.task, asked.open)}>
            {t('ownHome.finishAll')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
  return { tick, question };
}
