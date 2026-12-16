/**
 * Cloudflare Worker deployments and versions as feed rows. Pure; the reader in
 * cloudflare.ts fetches the inputs. A deployment is live only when its read
 * back shows one version at 100% of traffic.
 */
import type { DeploymentRow } from '@tuturuuu/internal-api/infrastructure';

const SHA = /\b[0-9a-f]{40}\b/;

export interface CloudflareDeploymentInput {
  script: string;
  id: string;
  createdAt: number;
  /** `workers/triggered_by`, e.g. `deployment` or `rollback`. */
  trigger: string | null;
  message: string | null;
  author: string | null;
  /** The version taking the largest share of traffic. */
  versionId: string | null;
  /** That version's share of traffic, as read back. */
  versionPercent?: number | null;
}

/** An uploaded Worker version; publishers write the commit SHA as its message. */
export interface CloudflareVersionInput {
  script: string;
  id: string;
  createdAt: number;
  sha: string | null;
  /** `workers/triggered_by`, e.g. `upload` or `version_upload`. */
  trigger: string | null;
  author: string | null;
}

export const scriptApp = (script: string) =>
  script.replace(/^tuturuuu-/, '') || script;

/**
 * A Worker belongs to a project only when it is that project's own Worker
 * (`tuturuuu-calendar` ~ `calendar`) or a Web route-family Worker named for it
 * (`tuturuuu-web-vinext-dashboard` ~ `dashboard`). Sibling Workers such as
 * `tuturuuu-meet-realtime` never stand for `meet`; an unmatched Worker is
 * listed on its own instead of lending another project its readback.
 */
export const scriptBelongsTo = (script: string, project: string) => {
  const app = scriptApp(script);
  return app === project || app === `web-vinext-${project}`;
};

/** Staging and preview Workers never stand for a production deployment. */
export const scriptEnvironment = (
  script: string
): DeploymentRow['environment'] =>
  /-(?:staging|preview)(?:-|$)/.test(script) ? 'staging' : 'production';

const receipts = (script: string): DeploymentRow['receipts'] => ({
  lane: null,
  epoch: null,
  reconciled: null,
  closedBy: null,
  plan: null,
  artifact: null,
  workflow: null,
  cloudflareScript: script,
});

/**
 * One Worker's deployments, newest first, as feed rows, plus versions uploaded
 * after the serving deployment that no deployment serves yet.
 */
export function cloudflareRows(
  deployments: readonly CloudflareDeploymentInput[],
  versions: readonly CloudflareVersionInput[] = []
): DeploymentRow[] {
  const versionById = new Map(versions.map((version) => [version.id, version]));
  const newestFirst = [...deployments].sort(
    (a, b) => b.createdAt - a.createdAt
  );
  const shaOf = (deployment: CloudflareDeploymentInput) =>
    (deployment.versionId
      ? versionById.get(deployment.versionId)?.sha
      : null) ??
    deployment.message?.match(SHA)?.[0] ??
    null;

  const rows: DeploymentRow[] = newestFirst.map((deployment, index) => {
    const newer = newestFirst[index - 1];
    const older = newestFirst
      .slice(index + 1)
      .find((candidate) => candidate.versionId !== deployment.versionId);
    const version = deployment.versionId
      ? versionById.get(deployment.versionId)
      : undefined;
    const uploadedAt =
      version && version.createdAt <= deployment.createdAt
        ? version.createdAt
        : null;
    const author = deployment.author ?? version?.author ?? null;
    return {
      id: `cloudflare:${deployment.script}:${deployment.id}`,
      source: 'cloudflare',
      app: scriptApp(deployment.script),
      environment: scriptEnvironment(deployment.script),
      kind: deployment.trigger === 'rollback' ? 'rollback' : 'deploy',
      status:
        index === 0
          ? 'ready'
          : newer?.trigger === 'rollback'
            ? 'rolled_back'
            : 'superseded',
      current: index === 0,
      sha: shaOf(deployment),
      branch: null,
      commitMessage: null,
      author: author ? { login: author, avatarUrl: null } : null,
      createdAt: deployment.createdAt,
      triggeredAt: uploadedAt,
      startedAt: uploadedAt,
      finishedAt: deployment.createdAt,
      durationMs:
        uploadedAt === null ? null : deployment.createdAt - uploadedAt,
      confirmedLiveAt:
        deployment.versionPercent === 100 ? deployment.createdAt : null,
      wait: null,
      versionId: deployment.versionId,
      runId: null,
      runUrl: null,
      url: null,
      redeployOf: null,
      rollbackTarget: older
        ? {
            id: older.id,
            sha: shaOf(older),
            versionId: older.versionId,
            createdAt: older.createdAt,
          }
        : null,
      failureReason: null,
      receipts: receipts(deployment.script),
    };
  });

  // Versions uploaded after the serving deployment that nothing serves yet:
  // staged releases and manual `cf workers versions create` uploads.
  const served = new Set(newestFirst.map((d) => d.versionId));
  const newestDeployment = newestFirst[0]?.createdAt ?? 0;
  for (const version of versions) {
    if (served.has(version.id) || version.createdAt <= newestDeployment)
      continue;
    rows.push({
      id: `cloudflare:${version.script}:version:${version.id}`,
      source: 'cloudflare',
      app: scriptApp(version.script),
      environment: scriptEnvironment(version.script),
      kind: 'upload',
      status: 'staged',
      current: false,
      sha: version.sha,
      branch: null,
      commitMessage: null,
      author: version.author
        ? { login: version.author, avatarUrl: null }
        : null,
      createdAt: version.createdAt,
      triggeredAt: version.createdAt,
      startedAt: version.createdAt,
      finishedAt: null,
      durationMs: null,
      confirmedLiveAt: null,
      wait: null,
      versionId: version.id,
      runId: null,
      runUrl: null,
      url: null,
      redeployOf: null,
      rollbackTarget: null,
      failureReason: null,
      receipts: receipts(version.script),
    });
  }
  return rows;
}
