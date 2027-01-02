export type TaskFailure =
  /** The session ended, or the account needs its second step again. */
  | 'signInAgain'
  | 'forbidden'
  | 'rateLimited'
  /** Nothing was sent, or a read got no answer. */
  | 'offline'
  | 'unavailable'
  | 'malformed'
  /** A write left the phone without a clear answer, so it may have worked. */
  | 'unconfirmed'
  | 'securityCheck'
  /** The task, list or board is not there any more. */
  | 'gone'
  /** The list or workspace takes no more tasks. */
  | 'full'
  | 'refused'
  /** The new task's ID is in use. */
  | 'idUnavailable'
  /** The board has no list a task could move to. */
  | 'noList'
  /** The board has no list for finished tasks, so nothing was moved. */
  | 'noDoneList'
  /** The account or workspace on screen changed. Nobody waits for this. */
  | 'stopped';

export class TaskError extends Error {
  constructor(readonly failure: TaskFailure) {
    super(`TaskError(${failure})`);
    this.name = 'TaskError';
  }
}
