import type { ModelPurpose } from '../../local-ai/catalog';
import type { LocalJob, Progress } from '../../local-ai/jobs';
import { sameModel } from './local-model-list';

/** The model a job is about: the one on its way, or the one that failed. */
export const modelOf = (job?: LocalJob) => job?.state === 'working' ? job.progress.model : job?.state === 'failed' ? job.model : undefined;

/** Whether a job is about this row, whichever of the two names the engine uses. */
export function isJobOf(job: LocalJob | undefined, ids: readonly (string | undefined)[]) {
  const model = modelOf(job);
  return model !== undefined && ids.some((id) => id !== undefined && (sameModel(model, id) || sameModel(id, model)));
}

/** How much has arrived, in whole percent. Undefined when that says nothing: before the size is known, and after the download. */
export function percentOf({ completed, total, phase }: Progress) {
  if (!total || (phase !== undefined && phase !== 'downloading')) return;
  return Math.min(100, Math.floor((100 * completed) / total));
}

/** Whether the load itself failed. Before that, it was the download. */
export const failedLoading = (error: string) => /^local_(?:memory|load|guard|model_purpose)/.test(error);

/** The request that does the same again. */
export function retryBody(job: Extract<LocalJob, { state: 'failed' }>, installed: boolean, purpose: ModelPurpose) {
  if (!job.model) return;
  // It was only brought into memory, not chosen for anything. `again`: a failed load can leave it there with its earlier length.
  if (!job.purposes && failedLoading(job.error)) return { action: 'load', model: job.model, purposes: [purpose], ...(job.error === 'local_guard' ? {} : { again: true }) };
  if (!job.purposes) return { action: 'pull', consent: true, model: job.model, purpose, use: false };
  return installed ? { action: 'use', model: job.model, purposes: job.purposes } : { action: 'pull', consent: true, setup: true, model: job.model, purposes: job.purposes };
}
