import type { MyTask } from '../data/account-api';
import { TaskError, type TaskService } from '../data/task-api';
import { isOpenList } from './task-form-controller';

/**
 * Marks a task done or not done the way `apps/mobile` does. Done moves it to
 * the board's first done list; on a board without one, it counts as done for
 * this person only. Not done undoes either of them.
 */
export class TaskCompletion {
  /** The list each task was in before this app marked it done. */
  private readonly movedFrom = new Map<string, string>();

  constructor(private readonly service: TaskService) {}

  async toggle(
    workspaceId: string,
    task: MyTask,
    signal: AbortSignal
  ): Promise<void> {
    const now = await this.service.task(workspaceId, task.id, signal);
    if (now.deleted) throw new TaskError('gone');
    // Someone else may have done the same; the list then only needs a refresh.
    if (!task.completed && now.completed) return;
    const inOpenList = isOpenList({ id: '', name: '', status: now.listStatus });
    if (task.completed && inOpenList) {
      await this.service.setPersonallyCompleted(task.id, false, signal);
      return;
    }
    const lists = now.boardId
      ? await this.service.lists(workspaceId, now.boardId, signal)
      : [];
    if (task.completed) {
      const earlier = this.movedFrom.get(task.id);
      const open = lists.filter(isOpenList);
      const target = open.find(({ id }) => id === earlier) ?? open[0];
      if (!target) throw new TaskError('noList');
      await this.service.update(
        workspaceId,
        task.id,
        { list_id: target.id },
        signal
      );
      this.movedFrom.delete(task.id);
      return;
    }
    const done = lists.find(({ status }) => status === 'done');
    if (!done) {
      await this.service.setPersonallyCompleted(task.id, true, signal);
      return;
    }
    if (now.listId) this.movedFrom.set(task.id, now.listId);
    await this.service.update(
      workspaceId,
      task.id,
      { list_id: done.id },
      signal
    );
  }
}
