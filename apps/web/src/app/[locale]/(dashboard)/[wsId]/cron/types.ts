import type { WorkspaceCronExecution, WorkspaceCronJob } from '@tuturuuu/types';

export type ManagedCronHttpMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

export interface ManagedCronHeaderConfig {
  name?: string;
  secretName?: string | null;
  /** A value is stored. The server never sends the value itself. */
  hasValue?: boolean;
}

export type ManagedWorkspaceCronJob = Omit<WorkspaceCronJob, 'dataset_id'> & {
  dataset_id: string | null;
  endpoint_url: string | null;
  failure_count: number | null;
  headers_config: ManagedCronHeaderConfig[] | null;
  http_method: ManagedCronHttpMethod | null;
  last_run_at: string | null;
  last_status: string | null;
  next_run_at: string | null;
  retry_count: number | null;
  timeout_ms: number | null;
};

/** A run as the lists show it, without the stored answer and error. */
export type ManagedWorkspaceCronExecution = Pick<
  WorkspaceCronExecution,
  'created_at' | 'end_time' | 'id' | 'job_id' | 'start_time' | 'status'
> & {
  duration_ms?: number | null;
  href?: string;
  http_status?: number | null;
  job?: string | null;
  workspace_cron_jobs?: { name?: string | null } | null;
};
