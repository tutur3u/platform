import { RECONCILE_JOB } from './processors/auto-publish-reconcile/catalog';
import { MOBILE_ISSUES_JOB } from './processors/mobile-issues';
import { PARENT_PUSH_JOB } from './processors/partner-parent-push';
import { WORKFLOW_STARTS_JOB } from './processors/github-workflow-starts';
import { TASKS_RECURRENCE_JOB } from './processors/tasks-recurrence';
import { isWebJob } from './web-gate';

// Scheduled jobs owned by Cron Control. Every job is disabled until its id is
// listed in CRON_CONTROL_ENABLED_JOBS; see the Cron Control runbook for the
// per-job cutover sequence away from the legacy Vercel/pg_cron owner.

export type ProcessorTarget =
  | 'infrastructure'
  | 'inventory'
  | 'pay'
  | 'tasks'
  | 'web';

// claim-fenced: the processor atomically claims its work.
// idempotent: repeated runs converge.
// handover: a concurrent run can duplicate a side effect, so the legacy owner
// must be removed before this job is enabled, and failures are not retried.
export type OverlapClass = 'claim-fenced' | 'handover' | 'idempotent';

export type WorkerProcessorId =
  | 'accounts-audit-retention'
  | 'ai-credit-unbilled-settlement'
  | 'ai-studio-retention'
  | 'ai-model-catalog-sync'
  | 'chat-realtime-revocations'
  | 'checkout-expiry'
  | 'cron-history-retention'
  | 'devbox-unauthorized-run-sweep'
  | 'edufest-sentinel'
  | 'external-app-exchange-audit-retention'
  | 'finance-bill-split-reminders'
  | 'fleet-access-consumer'
  | 'forms-upload-cleanup'
  | typeof MOBILE_ISSUES_JOB
  | 'mastermind-ship'
  | 'meet-attendance-erasure'
  | 'meet-attendance-retention'
  | 'meet-transcript-retention'
  | 'provider-cost-collection'
  | 'observability-cloudflare'
  | 'observability-github-actions'
  | 'observability-product-analytics'
  | 'observability-retention'
  | 'observability-slo-burn'
  | typeof PARENT_PUSH_JOB
  | typeof RECONCILE_JOB
  | 'qa-test-user-cleanup'
  | 'storage-access-audit-retention'
  | typeof TASKS_RECURRENCE_JOB
  | typeof WORKFLOW_STARTS_JOB;

// Native database maintenance: the Worker calls this private RPC with the
// service key; there is no legacy HTTP owner to opt in or fall back to.
export const DATABASE_MAINTENANCE_RPCS: Partial<
  Record<WorkerProcessorId, string>
> = {
  'accounts-audit-retention': 'accounts_purge',
  // Charges chat replies whose post-stream deduction failed; idempotent per
  // chat message and bounded to five attempts per charge.
  'ai-credit-unbilled-settlement': 'settle_unbilled_ai_charges',
  'ai-studio-retention': 'cleanup_ai_studio_retention_batch',
  'ai-model-catalog-sync': 'ai_model_catalog_sync',
  'cron-history-retention': 'prune_cron_history',
  'devbox-unauthorized-run-sweep': 'cancel_unauthorized_devbox_runs',
  'external-app-exchange-audit-retention': 'purge_external_app_exchange_events',
  'finance-bill-split-reminders': 'dispatch_finance_bill_split_reminders',
  // Claims expired Forms respondent uploads; the Worker then deletes their
  // storage objects and reservation rows.
  'forms-upload-cleanup': 'claim_expired_form_respondent_uploads',
  'meet-attendance-erasure': 'advance_meet_attendance_erasure_intents',
  'meet-attendance-retention': 'purge_expired_meet_attendance',
  'meet-transcript-retention': 'purge_meet_transcripts_batch',
  // Collects provider billing days; the RPC is the idempotent write target.
  'provider-cost-collection': 'record_provider_cost_day',
  // Observability collectors start with the source's stop fence RPC; they
  // read providers natively and have no legacy HTTP owner.
  'observability-cloudflare': 'observability_begin_ingest',
  'observability-github-actions': 'observability_begin_ingest',
  'observability-product-analytics': 'rollup_product_analytics_daily',
  'observability-retention': 'prune_observability_rollups',
  'observability-slo-burn': 'evaluate_observability_slos',
  // Claims queued phone alerts for the partner parent apps.
  [PARENT_PUSH_JOB]: 'claim_parent_portal_pushes',
  // Read-only reconciler: its only database call is the deduplicated root
  // operator alert for flagged auto-publish state.
  [RECONCILE_JOB]: 'send_root_operator_alert',
  // Lists expired accounts; the Worker then drives the ledger and Auth deletes.
  'qa-test-user-cleanup': 'qa_test_list_expired',
  'storage-access-audit-retention': 'prune_storage_access_events',
  [TASKS_RECURRENCE_JOB]: 'task_recurrence_claim',
};

export interface CronJob {
  cron: string;
  id: string;
  method: 'GET' | 'POST';
  overlap: OverlapClass;
  path: string;
  target: ProcessorTarget;
  timeoutMs: number;
  // Legacy ports require CRON_CONTROL_WORKER_PROCESSORS selection. Native
  // maintenance always uses its Worker processor once the job is enabled.
  workerProcessor?: WorkerProcessorId;
  /**
   * Admit only ticks whose UTC minute is a multiple of this, so a job can run
   * at a slower cadence on an existing trigger without adding a schedule to
   * the Worker's reviewed trigger set.
   */
  everyMinutes?: number;
}

export const IMMEDIATE_NOTIFICATIONS_CRON = '*/5 * * * *';
export const MAX_CONCURRENT_DISPATCHES = 4;
export const MAX_CONSECUTIVE_FAILURES = 5;
const DEFAULT_TIMEOUT_MS = 120_000;
// Long-running processors get a five-minute window plus completion margin.
const LONG_TIMEOUT_MS = 310_000;

function job(
  id: string,
  cron: string,
  target: ProcessorTarget,
  path: string,
  overlap: OverlapClass,
  options: Partial<
    Pick<CronJob, 'everyMinutes' | 'method' | 'timeoutMs' | 'workerProcessor'>
  > = {}
): CronJob {
  return {
    cron,
    id,
    method: options.method ?? 'GET',
    overlap,
    path,
    target,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    ...(options.workerProcessor
      ? { workerProcessor: options.workerProcessor }
      : {}),
    ...(options.everyMinutes ? { everyMinutes: options.everyMinutes } : {}),
  };
}

/** Whether a tick scheduled at [scheduledTime] admits [cronJob]. */
export function admitsTick(cronJob: CronJob, scheduledTime: number) {
  return (
    !cronJob.everyMinutes ||
    new Date(scheduledTime).getUTCMinutes() % cronJob.everyMinutes === 0
  );
}

// Cadences preserve the live legacy owner, not the stale source catalogs.
export const CRON_JOBS: readonly CronJob[] = Object.freeze([
  job(
    TASKS_RECURRENCE_JOB,
    '*/15 * * * *',
    'tasks',
    '/rest/v1/rpc/task_recurrence_claim',
    'claim-fenced',
    { method: 'POST', workerProcessor: TASKS_RECURRENCE_JOB }
  ),
  job(
    'finance-bill-split-reminders',
    '*/5 * * * *',
    'web',
    '/rest/v1/rpc/dispatch_finance_bill_split_reminders',
    'claim-fenced',
    {
      method: 'POST',
      workerProcessor: 'finance-bill-split-reminders',
      timeoutMs: 30_000,
    }
  ),
  job(
    'ai-credit-unbilled-settlement',
    '*/15 * * * *',
    'web',
    '/rest/v1/rpc/settle_unbilled_ai_charges',
    'claim-fenced',
    { workerProcessor: 'ai-credit-unbilled-settlement', timeoutMs: 30_000 }
  ),
  job(
    'database-cron-history-retention',
    '*/10 * * * *',
    'web',
    '/rest/v1/rpc/prune_cron_history',
    'idempotent',
    { workerProcessor: 'cron-history-retention', timeoutMs: 30_000 }
  ),
  job(
    'database-storage-access-audit-retention',
    '*/10 * * * *',
    'web',
    '/rest/v1/rpc/prune_storage_access_events',
    'idempotent',
    { workerProcessor: 'storage-access-audit-retention', timeoutMs: 30_000 }
  ),
  // Cancels queued devbox work whose owner lost root membership or an active
  // personal grant. The RPC scans at most p_limit of the oldest queued rows,
  // so each slot is bounded; the claim gate refuses such rows meanwhile.
  job(
    'database-devbox-unauthorized-run-sweep',
    '*/10 * * * *',
    'web',
    '/rest/v1/rpc/cancel_unauthorized_devbox_runs',
    'idempotent',
    { workerProcessor: 'devbox-unauthorized-run-sweep', timeoutMs: 30_000 }
  ),
  // Daily at 01:17 GMT+7. Stays out of CRON_CONTROL_ENABLED_JOBS until
  // attendance retention is admitted. The database fence starts closed.
  job(
    'meet-attendance-retention',
    '17 18 * * *',
    'web',
    '/rest/v1/rpc/purge_expired_meet_attendance',
    'idempotent',
    { workerProcessor: 'meet-attendance-retention', timeoutMs: 30_000 }
  ),
  // Every 30 minutes. At most four claims of 20 expired Forms respondent
  // uploads per slot; FORMS_UPLOAD_CLEANUP_MODE must also be 'delete'.
  job(
    'forms-upload-cleanup',
    '*/30 * * * *',
    'web',
    '/rest/v1/rpc/claim_expired_form_respondent_uploads',
    'claim-fenced',
    { workerProcessor: 'forms-upload-cleanup', timeoutMs: 60_000 }
  ),
  // Every 10 minutes. Erases room copies for confirmed attendance erasure
  // intents through the Meet realtime binding. Room claims carry a lease, so
  // an overlapping slot skips them. Stays out of CRON_CONTROL_ENABLED_JOBS
  // until attendance is admitted. The database fence starts closed.
  job(
    'meet-attendance-erasure',
    '*/10 * * * *',
    'web',
    '/rest/v1/rpc/advance_meet_attendance_erasure_intents',
    'claim-fenced',
    { workerProcessor: 'meet-attendance-erasure', timeoutMs: 60_000 }
  ),
  // Daily, sharing the media cleanup trigger. The database fence keeps it a
  // no-op (or a count-only dry run) until deletion is separately approved.
  job(
    'meet-transcript-retention',
    '17 3 * * *',
    'web',
    '/rest/v1/rpc/purge_meet_transcripts_batch',
    'idempotent',
    { workerProcessor: 'meet-transcript-retention', timeoutMs: 150_000 }
  ),
  // Daily at 02:43 GMT+7 (19:43 UTC), sharing the AI Studio retention trigger.
  // At most 8 calls of 1,000 rows per slot. Until 2026-12-07 23:59 GMT+7 a
  // missing purge function (404 PGRST202) stops the slot without charging the
  // failure budget. Stays out of CRON_CONTROL_ENABLED_JOBS until admitted.
  job(
    'external-app-exchange-audit-retention',
    '43 19 * * *',
    'web',
    '/rest/v1/rpc/purge_external_app_exchange_events',
    'idempotent',
    {
      workerProcessor: 'external-app-exchange-audit-retention',
      timeoutMs: 150_000,
    }
  ),
  // Daily at 02:43 GMT+7 (19:43 UTC), sharing the AI Studio retention trigger.
  job(
    'ai-model-catalog-sync',
    '43 19 * * *',
    'web',
    '/rest/v1/rpc/ai_model_catalog_sync',
    'claim-fenced',
    {
      method: 'POST',
      workerProcessor: 'ai-model-catalog-sync',
      timeoutMs: 40_000,
    }
  ),
  // Daily at 02:43 GMT+7 (19:43 UTC), the low-traffic window. Counts only
  // until AI_STUDIO_RETENTION_MODE is 'delete'; 'off' is the kill switch.
  job(
    'ai-studio-retention',
    '43 19 * * *',
    'web',
    '/rest/v1/rpc/cleanup_ai_studio_retention_batch',
    'idempotent',
    { workerProcessor: 'ai-studio-retention', timeoutMs: 150_000 }
  ),
  job(
    'fleet-access-consumer',
    '*/15 * * * *',
    'web',
    '/api/v1/fleet/consumer/',
    'claim-fenced',
    {
      method: 'POST',
      workerProcessor: 'fleet-access-consumer',
      timeoutMs: 90_000,
    }
  ),
  // Observability (apps/docs/build/devops/observability-analytics.mdx). The
  // collectors also need their source's database control row set to
  // 'dry_run' or 'on'; rows start 'off'. Each run makes at most the row's
  // max_requests_per_run provider requests (hard cap 10).
  job(
    'observability-cloudflare',
    '*/15 * * * *',
    'web',
    '/rest/v1/rpc/observability_begin_ingest',
    'idempotent',
    { workerProcessor: 'observability-cloudflare', timeoutMs: 60_000 }
  ),
  job(
    'observability-github-actions',
    '*/30 * * * *',
    'web',
    '/rest/v1/rpc/observability_begin_ingest',
    'idempotent',
    { workerProcessor: 'observability-github-actions', timeoutMs: 60_000 }
  ),
  job(
    'observability-product-analytics',
    '*/30 * * * *',
    'web',
    '/rest/v1/rpc/rollup_product_analytics_daily',
    'idempotent',
    { workerProcessor: 'observability-product-analytics', timeoutMs: 45_000 }
  ),
  // Evaluates SLO burn after each Cloudflare collection slot and delivers
  // each alert transition once through the shared operator alert sender.
  job(
    'observability-slo-burn',
    '*/15 * * * *',
    'web',
    '/rest/v1/rpc/evaluate_observability_slos',
    'idempotent',
    { workerProcessor: 'observability-slo-burn', timeoutMs: 45_000 }
  ),
  job(
    'observability-retention',
    '*/10 * * * *',
    'web',
    '/rest/v1/rpc/prune_observability_rollups',
    'idempotent',
    { workerProcessor: 'observability-retention', timeoutMs: 30_000 }
  ),
  job(
    MOBILE_ISSUES_JOB,
    '*/30 * * * *',
    'web',
    '/api/v1/mastermind/fleet/alerts',
    'idempotent',
    {
      workerProcessor: MOBILE_ISSUES_JOB,
      timeoutMs: 25_000,
    }
  ),
  // Mastermind ship collector: GitHub deployments/CI/pending commits and
  // Cloudflare Worker versions into the Mastermind store. Its target is the
  // store; owners also start a run with "Check now" (src/ship-check.ts).
  // Every second minute on the one-minute trigger: the 70-second lease ends
  // before the next admitted slot.
  job('mastermind-ship', '* * * * *', 'web', '/v1/ops', 'idempotent', {
    everyMinutes: 2,
    workerProcessor: 'mastermind-ship',
    timeoutMs: 20_000,
  }),
  // EduFest event-day sentinel: one hall health read per minute, alerts to
  // Mira and the owner, bounded auto-recovery. Its target is the Mastermind
  // store holding its state; one attempt keeps the 55-second lease inside the
  // minute. Off until listed in CRON_CONTROL_ENABLED_JOBS for the event; see
  // apps/docs/build/devops/edufest-oncall.mdx.
  job('edufest-sentinel', '* * * * *', 'web', '/v1/ops', 'idempotent', {
    workerProcessor: 'edufest-sentinel',
    timeoutMs: 25_000,
  }),
  // Phone alerts for the EASY parent app: at most four claims of 25 per slot,
  // three tries within an hour each. Stays out of CRON_CONTROL_ENABLED_JOBS
  // until the partner's Apple and Firebase keys exist; the database switch
  // parent_portal_partners.push_enabled starts closed. See
  // apps/docs/build/devops/easy-parent-app-release.mdx.
  job(
    PARENT_PUSH_JOB,
    '* * * * *',
    'web',
    '/rest/v1/rpc/claim_parent_portal_pushes',
    'claim-fenced',
    { method: 'POST', workerProcessor: PARENT_PUSH_JOB, timeoutMs: 40_000 }
  ),
  // Hourly (minute 0 of the existing 30-minute trigger). Read-only: GitHub
  // fence variables and the production ref, then each automatic Worker's
  // active deployment and build-info, within a fixed request budget. Stays
  // out of CRON_CONTROL_ENABLED_JOBS until the release owner admits it; see
  // apps/docs/build/devops/production-auto-publish-reconciler.mdx.
  job(
    RECONCILE_JOB,
    '*/30 * * * *',
    'web',
    '/rest/v1/rpc/send_root_operator_alert',
    'idempotent',
    { everyMinutes: 60, workerProcessor: RECONCILE_JOB, timeoutMs: 45_000 }
  ),
  // Starts a fixed list of GitHub workflows on main when GitHub's own timer
  // did not. Off until listed in CRON_CONTROL_ENABLED_JOBS, and then only for
  // the files named in GITHUB_WORKFLOW_STARTS. The two-minute lease ends
  // before the next slot. The path is informative; the processor builds its own URLs.
  job(
    WORKFLOW_STARTS_JOB,
    '*/5 * * * *',
    'web',
    '/repos/tutur3u/platform/actions/workflows',
    'claim-fenced',
    {
      method: 'POST',
      workerProcessor: WORKFLOW_STARTS_JOB,
      timeoutMs: 45_000,
    }
  ),
  job(
    'provider-cost-collection',
    '17 3 * * *',
    'web',
    '/rest/v1/rpc/record_provider_cost_day',
    'idempotent',
    { workerProcessor: 'provider-cost-collection', timeoutMs: 150_000 }
  ),
  job(
    'tasks-cleanup-media',
    '17 3 * * *',
    'tasks',
    '/api/cron/tasks/cleanup-media',
    'idempotent',
    { timeoutMs: LONG_TIMEOUT_MS }
  ),
  job(
    'pay-products',
    '0 */12 * * *',
    'pay',
    '/api/cron/payment/products',
    'idempotent'
  ),
  job(
    'finance-exchange-rates',
    '0 6 * * *',
    'web',
    '/api/cron/finance/exchange-rates',
    'idempotent',
    { method: 'POST' }
  ),
  job(
    'calendar-smart-schedule',
    '0 */6 * * *',
    'infrastructure',
    '/api/cron/calendar/smart-schedule',
    'handover',
    { timeoutMs: LONG_TIMEOUT_MS }
  ),
  job(
    'infrastructure-sync-trust-cache',
    '*/10 * * * *',
    'infrastructure',
    '/api/cron/infrastructure/sync-trust-cache',
    'idempotent'
  ),
  job(
    'web-notification-batches',
    '*/15 * * * *',
    'web',
    '/api/cron/process-notification-batches',
    'claim-fenced',
    { timeoutMs: LONG_TIMEOUT_MS }
  ),
  job(
    'web-report-automation',
    '*/15 * * * *',
    'web',
    '/api/cron/process-report-automation',
    'claim-fenced'
  ),
  job(
    'web-topic-announcements',
    '*/15 * * * *',
    'web',
    '/api/cron/process-topic-announcement-queue',
    'claim-fenced'
  ),
  job(
    'calendar-provider-sync',
    '*/15 * * * *',
    'infrastructure',
    '/api/cron/calendar/provider-sync',
    'claim-fenced',
    { timeoutMs: LONG_TIMEOUT_MS }
  ),
  job(
    'database-accounts-audit-retention',
    '*/15 * * * *',
    'web',
    '/rest/v1/rpc/accounts_purge',
    'claim-fenced',
    { workerProcessor: 'accounts-audit-retention', timeoutMs: 30_000 }
  ),
  // Deletes expired QA test accounts, at most 25 per slot, natively in the
  // Worker. The ledger lease and the database stop fence
  // (private.qa_test_user_control) make repeated or overlapping slots
  // converge; unknown Auth outcomes stay leased.
  job(
    'qa-test-user-cleanup',
    '*/15 * * * *',
    'web',
    '/rest/v1/rpc/qa_test_list_expired',
    'claim-fenced',
    {
      method: 'POST',
      // Two-attempt lease: a 90-second processor deadline per slot.
      timeoutMs: 45_000,
      workerProcessor: 'qa-test-user-cleanup',
    }
  ),
  job(
    'web-post-email-queue',
    '*/30 * * * *',
    'web',
    '/api/cron/process-post-email-queue',
    'claim-fenced',
    { timeoutMs: LONG_TIMEOUT_MS }
  ),
  job(
    'inventory-checkout-expiry',
    '*/5 * * * *',
    'inventory',
    '/api/cron/inventory/checkout-expiry',
    'claim-fenced',
    { workerProcessor: 'checkout-expiry' }
  ),
  job(
    'chat-realtime-revocations',
    '*/5 * * * *',
    'web',
    '/v1/publish',
    'idempotent',
    {
      method: 'POST',
      timeoutMs: 25_000,
      workerProcessor: 'chat-realtime-revocations',
    }
  ),
  job(
    'web-deadline-reminders',
    '*/5 * * * *',
    'web',
    '/api/cron/tasks/deadline-reminders',
    'handover'
  ),
]);

export const CRON_TRIGGERS: readonly string[] = Object.freeze([
  ...new Set([IMMEDIATE_NOTIFICATIONS_CRON, ...CRON_JOBS.map((j) => j.cron)]),
]);

export const TARGET_ORIGIN_VARS = {
  infrastructure: 'INFRASTRUCTURE_ORIGIN',
  inventory: 'INVENTORY_ORIGIN',
  pay: 'PAY_ORIGIN',
  tasks: 'TASKS_ORIGIN',
  web: 'WEB_ORIGIN',
} as const satisfies Record<ProcessorTarget, string>;

// Each legacy project authenticates its scheduler with its own CRON_SECRET.
export const TARGET_SECRET_VARS = {
  infrastructure: 'CRON_SECRET_INFRASTRUCTURE',
  inventory: 'CRON_SECRET_INVENTORY',
  pay: 'CRON_SECRET_PAY',
  tasks: 'CRON_SECRET_TASKS',
  web: 'CRON_SECRET_WEB',
} as const satisfies Record<ProcessorTarget, string>;

export function maxAttempts(cronJob: CronJob) {
  return isWebJob(cronJob.id) ||
    cronJob.overlap === 'handover' ||
    cronJob.id === 'fleet-access-consumer' ||
    cronJob.id === 'edufest-sentinel' ||
    cronJob.id === 'ai-model-catalog-sync' ||
    cronJob.id === TASKS_RECURRENCE_JOB
    ? 1
    : 2;
}

// Long enough for every attempt and backoff; an expired lease lets a later
// slot run even if a completion write was lost.
export function leaseMs(cronJob: CronJob) {
  return cronJob.timeoutMs * maxAttempts(cronJob) + 30_000;
}

// Worker processors must finish, and record their outcome, inside the lease
// so a later slot never claims while a run is still working.
export const PROCESSOR_LEASE_MARGIN_MS = 30_000;
export function processorDeadlineMs(cronJob: CronJob) {
  return leaseMs(cronJob) - PROCESSOR_LEASE_MARGIN_MS;
}

export function findJob(id: string) {
  return CRON_JOBS.find((cronJob) => cronJob.id === id);
}

export function parseEnabledJobs(value: string | undefined) {
  const enabled = new Set<string>();
  const unknown: string[] = [];
  for (const id of (value ?? '').split(',')) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    if (findJob(trimmed)) enabled.add(trimmed);
    else unknown.push(trimmed);
  }
  return { enabled, unknown };
}

// The minute a tick was scheduled for, independent of delivery delay.
export function scheduleSlot(scheduledTime: number) {
  return new Date(Math.floor(scheduledTime / 60_000) * 60_000).toISOString();
}
