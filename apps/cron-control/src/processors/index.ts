import { reconcileAiModelCatalog } from './ai-model-catalog';
import { purgeAccountsAudit } from './accounts-audit-retention';
import { RECONCILE_JOB, reconcileAutoPublish } from './auto-publish-reconcile';
import type { WorkerProcessorId } from '../jobs';
import { settleUnbilledAiCharges } from './ai-credit-unbilled-settlement';
import { purgeAiStudioRetention } from './ai-studio-retention';
import { recoverChatRevocations } from './chat-realtime-revocations';
import { expireCheckouts } from './checkout-expiry';
import { pruneCronHistory } from './cron-history-retention';
import { sweepUnauthorizedDevboxRuns } from './devbox-unauthorized-run-sweep';
import { runEdufestSentinel } from './edufest-sentinel';
import { purgeExternalAppExchangeAudit } from './external-app-exchange-audit-retention';
import { dispatchBillSplitReminders } from './finance-bill-split-reminders';
import { consumeFleetIntents } from './fleet-access-consumer';
import { cleanupFormUploads } from './forms-upload-cleanup';
import { startWorkflows, WORKFLOW_STARTS_JOB } from './github-workflow-starts';
import { collectShip } from './mastermind-ship';
import { collectMobileIssues, MOBILE_ISSUES_JOB } from './mobile-issues';
import { eraseMeetAttendance } from './meet-attendance-erasure';
import { retainMeetAttendance } from './meet-attendance-retention';
import { purgeMeetTranscripts } from './meet-transcript-retention';
import { PARENT_PUSH_JOB, sendParentPushes } from './partner-parent-push';
import { collectProviderCosts } from './provider-cost-collection';
import {
  collectCloudflareObservability,
  collectGithubObservability,
  evaluateObservabilitySlos,
  pruneObservability,
  rollupProductAnalytics,
} from './observability';
import { cleanupQaTestUsers } from './qa-test-user-cleanup';
import { pruneStorageAccessEvents } from './storage-access-audit-retention';
import {
  generateRecurringTasks,
  TASKS_RECURRENCE_JOB,
} from './tasks-recurrence';
import type { ProcessorContext, ProcessorResult } from './types';

export const WORKER_PROCESSORS: Record<
  WorkerProcessorId,
  (context: ProcessorContext) => Promise<ProcessorResult>
> = {
  'accounts-audit-retention': purgeAccountsAudit,
  'ai-credit-unbilled-settlement': settleUnbilledAiCharges,
  'ai-studio-retention': purgeAiStudioRetention,
  'ai-model-catalog-sync': reconcileAiModelCatalog,
  'chat-realtime-revocations': recoverChatRevocations,
  'checkout-expiry': expireCheckouts,
  'cron-history-retention': pruneCronHistory,
  'devbox-unauthorized-run-sweep': sweepUnauthorizedDevboxRuns,
  'edufest-sentinel': runEdufestSentinel,
  'external-app-exchange-audit-retention': purgeExternalAppExchangeAudit,
  'finance-bill-split-reminders': dispatchBillSplitReminders,
  'fleet-access-consumer': consumeFleetIntents,
  'forms-upload-cleanup': cleanupFormUploads,
  'mastermind-ship': collectShip,
  [MOBILE_ISSUES_JOB]: collectMobileIssues,
  'meet-attendance-erasure': eraseMeetAttendance,
  'meet-attendance-retention': retainMeetAttendance,
  'meet-transcript-retention': purgeMeetTranscripts,
  [PARENT_PUSH_JOB]: sendParentPushes,
  'provider-cost-collection': (context) => collectProviderCosts(context),
  'observability-cloudflare': collectCloudflareObservability,
  'observability-github-actions': collectGithubObservability,
  'observability-product-analytics': rollupProductAnalytics,
  'observability-retention': pruneObservability,
  'observability-slo-burn': evaluateObservabilitySlos,
  [RECONCILE_JOB]: reconcileAutoPublish,
  'qa-test-user-cleanup': cleanupQaTestUsers,
  'storage-access-audit-retention': pruneStorageAccessEvents,
  [TASKS_RECURRENCE_JOB]: generateRecurringTasks,
  [WORKFLOW_STARTS_JOB]: startWorkflows,
};
