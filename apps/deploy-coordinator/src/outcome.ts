// How a reported call changes a deployment row.
import type { AuditLink, CompleteInput, Deployment } from './types';

export function applyOutcome(deployment: Deployment, input: CompleteInput) {
  deployment.status = input.outcome;
  deployment.url = input.url ?? deployment.url;
  deployment.artifact = input.artifact ?? deployment.artifact;
  deployment.failureReason =
    input.outcome === 'failed' ? (input.failureReason ?? 'FAILED') : null;
}

// The newest reporting token wins; a published commit is never forgotten.
export function recordAudit(deployment: Deployment, next?: AuditLink) {
  if (next)
    deployment.audit = {
      ...next,
      publishedSha: next.publishedSha ?? deployment.audit?.publishedSha ?? null,
    };
}
