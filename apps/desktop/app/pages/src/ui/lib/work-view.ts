import type { WorkFiles, WorkJob, WorkState } from '../../work/types';

/** What is shown first: what goes on, then what needs the person, then what stands still. */
const ORDER: WorkState[] = ['working', 'attention', 'waiting', 'paused'];

/** The one job the sign stands for. One whose end is in sight goes before one that only turns. */
export const firstJob = (jobs: readonly WorkJob[]): WorkJob | undefined => ORDER.flatMap((state) => {
  const found = jobs.filter((job) => job.state === state);
  return found.find((job) => job.total) ?? found[0] ?? [];
})[0];

/** Whole percent, and 100 only at the end. Undefined while nobody knows how much there is. */
export const percentDone = ({ done, total }: Pick<WorkJob, 'done' | 'total'>) =>
  total && done !== undefined ? done >= total ? 100 : Math.min(99, Math.max(0, Math.floor(100 * done / total))) : undefined;

export type Sign = WorkState | 'done' | 'current' | 'idle';
/** What the sign shows. `ended`: work was over a moment ago. `current` only when nothing runs or waits and every file was read. */
export const signOf = (first: WorkJob | undefined, ended: boolean, files: WorkFiles | undefined): Sign =>
  first?.state ?? (ended ? 'done' : files?.unread === 0 ? 'current' : 'idle');

export const allFiles = ({ read, unread }: WorkFiles) => read + unread;
