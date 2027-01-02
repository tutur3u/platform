import {
  isTaskBoardOpenStatus,
  listForDone,
  listForReopen,
} from '../../../../packages/utils/src/task-finished-lists';
import type { MyTask } from '../data/account-api';
import { TaskError, type TaskService } from '../data/task-api';

/**
 * Marks a task done or not done. Done moves it to the board's list for done
 * tasks. On a board without one nothing moves, and the person can mark the task
 * for themselves. Not done undoes either of them.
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
    if (task.completed && isTaskBoardOpenStatus(now.listStatus)) {
      await this.service.setPersonallyCompleted(task.id, false, signal);
      return;
    }
    const lists = now.boardId
      ? await this.service.lists(workspaceId, now.boardId, signal)
      : [];
    const target = task.completed
      ? listForReopen(lists, this.movedFrom.get(task.id))
      : listForDone(lists);
    if (!target) throw new TaskError(task.completed ? 'noList' : 'noDoneList');
    if (!task.completed && now.listId) this.movedFrom.set(task.id, now.listId);
    await this.service.update(
      workspaceId,
      task.id,
      { list_id: target.id },
      signal
    );
    if (task.completed) this.movedFrom.delete(task.id);
  }

  /** Everybody else still sees the task as open. */
  markForMe(task: MyTask, signal: AbortSignal): Promise<void> {
    return this.service.setPersonallyCompleted(task.id, true, signal);
  }
}
