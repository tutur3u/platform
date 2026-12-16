/**
 * Read-only Cloudflare reads for the deployment feed: the account's Workers,
 * each one's recent deployments and recent versions. A version carries the
 * commit SHA its publisher wrote as the version message, so manual `cf`
 * uploads and deployments join their commits too. The token needs only
 * Account > Workers Scripts > Read. Every read is bounded and a failed read
 * resolves null; the feed then reports Cloudflare as unavailable or partial.
 */
import {
  boundedFetch,
  type Fetcher,
  readBoundedJson,
} from '../production-status/aggregate';
import type {
  CloudflareDeploymentInput,
  CloudflareVersionInput,
} from './model';

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 5000;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const SCRIPT = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const SHA = /\b[0-9a-f]{40}\b/;
/** Workers read per snapshot, most recently changed first. */
export const MAX_WORKERS = 120;
export const DEPLOYMENTS_PER_WORKER = 8;
export const VERSIONS_PER_WORKER = 10;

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

/** Account Worker names, most recently modified first. */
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
        versionPercent: primary?.percentage ?? null,
      },
    ];
  });
}

/** One Worker's versions; the SHA comes from the version message. */
export function parseVersions(
  script: string,
  value: unknown
): CloudflareVersionInput[] | null {
  const body = record(value);
  const result = body?.result;
  const items = Array.isArray(result) ? result : record(result)?.items;
  if (!body || body.success !== true || !Array.isArray(items)) return null;
  return items.flatMap((entry) => {
    const version = record(entry);
    const id = text(version?.id);
    const metadata = record(version?.metadata);
    const createdAt = time(metadata?.created_on);
    if (!version || !id || createdAt === null) return [];
    const annotations = record(version.annotations);
    const message =
      text(annotations?.['workers/message'])?.slice(0, 500) ?? null;
    return [
      {
        script,
        id,
        createdAt,
        sha: message?.match(SHA)?.[0] ?? null,
        trigger: text(annotations?.['workers/triggered_by']),
        author: authorName(metadata?.author_email),
      },
    ];
  });
}

export function createCloudflareReader(
  config: CloudflareConfig,
  fetcher: Fetcher,
  timeoutMs = TIMEOUT_MS
) {
  // The last failure per kind of read, shown on the page instead of a bare
  // "unavailable": an HTTP status with Cloudflare's error code, a timeout or
  // an oversized body.
  const failures = new Map<string, string>();
  const read = async (kind: string, path: string) => {
    const state: { failure: string | null; timedOut: boolean } = {
      failure: null,
      timedOut: false,
    };
    const body = await boundedFetch(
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
      async (response, controller) => {
        if (!response.ok) {
          const json = await readBoundedJson(
            response,
            controller,
            MAX_BYTES
          ).catch(() => null);
          const first = (record(json)?.errors as unknown[] | undefined)?.[0];
          const code = record(first)?.code;
          state.failure = `http_${response.status}${typeof code === 'number' ? `:${code}` : ''}`;
          return null;
        }
        try {
          return await readBoundedJson(response, controller, MAX_BYTES);
        } catch (error) {
          state.failure =
            error instanceof RangeError ? 'too_large' : 'bad_body';
          throw error;
        }
      },
      () => {
        state.timedOut = true;
      }
    );
    if (body === null)
      failures.set(
        kind,
        state.timedOut ? 'timeout' : (state.failure ?? 'network')
      );
    else failures.delete(kind);
    return body;
  };

  return {
    async scripts() {
      const parsed = parseScripts(await read('scripts', 'workers/scripts'));
      if (!parsed && !failures.has('scripts'))
        failures.set('scripts', 'bad_response');
      return parsed;
    },
    async deployments(script: string) {
      if (!SCRIPT.test(script)) return null;
      const parsed = parseDeployments(
        script,
        await read('deployments', `workers/scripts/${script}/deployments`)
      );
      if (!parsed) return null;
      return parsed
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, DEPLOYMENTS_PER_WORKER);
    },
    async versions(script: string) {
      if (!SCRIPT.test(script)) return null;
      const parsed = parseVersions(
        script,
        await read(
          'versions',
          `workers/scripts/${script}/versions?page=1&per_page=${VERSIONS_PER_WORKER}`
        )
      );
      if (!parsed) return null;
      return parsed
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, VERSIONS_PER_WORKER);
    },
    /** `kind:reason` for each kind of read whose last attempt failed. */
    errors() {
      return [...failures].map(([kind, reason]) => `${kind}:${reason}`);
    },
  };
}
