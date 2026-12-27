import type { RecordData } from '../types';

const TASKS = 'default-tasks';

/** Whether a task's status already says what its Done says, so that one of them is enough. */
export const statusSaysDone = (collectionId: string, data: RecordData) =>
  collectionId === TASKS && Boolean(data.status) && (data.status === 'done') === (data.done === true);

/** Done follows a status typed by a person. On its own, a kept Done would set the status back. */
export const withDone = (collectionId: string, values: RecordData): RecordData =>
  collectionId === TASKS && 'status' in values && !('done' in values) ? { ...values, done: values.status === 'done' } : values;
