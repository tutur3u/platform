/**
 * Read-only Cloudflare reads for the deployment feed: the account's Tuturuuu
 * Workers and each one's recent deployments. The token needs only Account >
 * Workers Scripts > Read. Every read is bounded and a failed read resolves
 * null; the feed then reports Cloudflare as unavailable or partial.
 */
import {
  boundedFetch,
  type Fetcher,
  readBoundedJson,
} from '../production-status/aggregate';
import type { CloudflareDeploymentInput } from './model';

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 5000;
const MAX_BYTES = 1024 * 1024;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const SCRIPT = /^tuturuuu-[a-z0-9-]{1,60}$/;
/** Workers read per snapshot, most recently changed first. */
export const MAX_WORKERS = 24;
export const DEPLOYMENTS_PER_WORKER = 8;

export interface CloudflareConfig {
  accountId: string;
  token: string;
}

export function readCloudflareConfig(
  env: Record<string, string | undefined> = process.env
): CloudflareConfig | null {
  const accountId = env.DEPLOYMENTS_CLOUDFLARE_ACCOUNT_ID?.trim();
  const token = env.DEPLOYMENTS_CLOUDFLARE_READ_TOKEN?.trim();
  if (!accountId || !token || !ACCOUNT_ID.test(accountId)) return null;
  return { accountId, token };
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 ? value : null;
const time = (value: unknown) => {
  const raw = text(value);
  const parsed = raw ? Date.parse(raw) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};

/** Tuturuuu Worker names, most recently modified first. */
export function parseScripts(value: unknown): string[] | null {
  const body = record(value);
  if (!body || body.success !== true || !Array.isArray(body.result))
    return null;
  return body.result
    .flatMap((entry) => {
      const script = record(entry);
      const id = text(script?.id);
      if (!id || !SCRIPT.test(id)) return [];
      return [{ id, modified: time(script?.modified_on) ?? 0 }];
    })
    .sort((a, b) => b.modified - a.modified)
    .map((script) => script.id);
}

// Only the part before the @: the feed shows who deployed, not an address.
const authorName = (value: unknown) => text(value)?.split('@', 1)[0] ?? null;

export function parseDeployments(
  script: string,
  value: unknown
): CloudflareDeploymentInput[] | null {
  const body = record(value);
  const deployments = record(body?.result)?.deployments;
  if (!body || body.success !== true || !Array.isArray(deployments))
    return null;
  return deployments.flatMap((entry) => {
    const deployment = record(entry);
    const id = text(deployment?.id);
    const createdAt = time(deployment?.created_on);
    if (!deployment || !id || createdAt === null) return [];
    const annotations = record(deployment.annotations);
    const versions = Array.isArray(deployment.versions)
      ? deployment.versions.flatMap((item) => {
          const version = record(item);
          const versionId = text(version?.version_id);
          return versionId
            ? [
                {
                  versionId,
                  percentage:
                    typeof version?.percentage === 'number'
                      ? version.percentage
                      : 0,
                },
              ]
            : [];
        })
      : [];
    const primary = versions.sort((a, b) => b.percentage - a.percentage)[0];
    return [
      {
        script,
        id,
        createdAt,
        trigger: text(annotations?.['workers/triggered_by']),
        message: text(annotations?.['workers/message'])?.slice(0, 500) ?? null,
        author: authorName(deployment.author_email),
        versionId: primary?.versionId ?? null,
      },
    ];
  });
}

export function createCloudflareReader(
  config: CloudflareConfig,
  fetcher: Fetcher,
  timeoutMs = TIMEOUT_MS
) {
  const read = (path: string) =>
    boundedFetch(
      fetcher,
      `${API}/accounts/${config.accountId}/${path}`,
      {
        headers: {
          Authorization: `Bearer ${config.token}`,
          Accept: 'application/json',
        },
        redirect: 'manual',
        cache: 'no-store',
      },
      timeoutMs,
      (response, controller) =>
        response.ok ? readBoundedJson(response, controller, MAX_BYTES) : null
    );

  return {
    async scripts() {
      return parseScripts(await read('workers/scripts'));
    },
    async deployments(script: string) {
      if (!SCRIPT.test(script)) return null;
      const parsed = parseDeployments(
        script,
        await read(`workers/scripts/${script}/deployments`)
      );
      if (!parsed) return null;
      return parsed
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, DEPLOYMENTS_PER_WORKER);
    },
  };
}
