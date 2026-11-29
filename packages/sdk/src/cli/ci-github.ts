import { execFileSync } from 'node:child_process';
import type { CiCache, Upstream } from './ci-cache';

// GitHub REST access for `ttr ci`. The token stays in memory: it is never
// written to the cache, the lock files, logs or error messages.

export const GITHUB_API = 'https://api.github.com';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

export function resolveGithubToken(
  env: NodeJS.ProcessEnv = process.env,
  exec: () => string = () =>
    execFileSync('gh', ['auth', 'token'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    })
) {
  const fromEnv = env.GH_TOKEN || env.GITHUB_TOKEN;
  if (fromEnv) return fromEnv.trim();
  try {
    const token = exec().trim();
    if (token) return token;
  } catch {}
  throw new Error(
    'No GitHub token: set GH_TOKEN/GITHUB_TOKEN or run `gh auth login`.'
  );
}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

async function githubBytes(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error('GitHub response exceeds the 8 MiB cache limit.');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}

export async function githubJson(response: Response): Promise<unknown> {
  try {
    return JSON.parse((await githubBytes(response)).toString('utf8'));
  } catch {
    throw new Error(
      'GitHub returned an unreadable or oversized JSON response.'
    );
  }
}

export function downloadKind(path: string) {
  if (/\/actions\/jobs\/\d+(?:\/steps\/\d+)?\/logs\/?$/u.test(path))
    return 'text';
  if (
    /\/actions\/(?:runs\/\d+(?:\/attempts\/\d+)?\/logs|artifacts\/\d+\/zip)\/?$/u.test(
      path
    )
  )
    return 'archive';
  return undefined;
}

const storageHost =
  /\.(?:actions\.githubusercontent\.com|blob\.core\.windows\.net)$/u;

async function readDownload(
  url: string,
  response: Response,
  fetchImpl: typeof fetch,
  signal: AbortSignal
) {
  let download = response;
  const location = response.headers.get('location');
  if (response.status === 302 && location) {
    const source = new URL(url);
    const target = new URL(location, source);
    if (
      target.protocol !== 'https:' ||
      target.username ||
      target.password ||
      target.port ||
      (target.origin !== source.origin && !storageHost.test(target.hostname))
    )
      return { status: 502, headers: response.headers };
    await response.body?.cancel();
    // Signed storage URLs grant access without GitHub API credentials.
    download = await fetchImpl(target.href, { signal, redirect: 'manual' });
  }
  return {
    status: download.status,
    headers: response.headers,
    body: download.ok
      ? (await githubBytes(download)).toString('base64')
      : undefined,
  };
}

export function githubUpstream(
  token: () => string,
  fetchImpl: typeof fetch = fetch
): Upstream {
  return async (url, { etag }) => {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token()}`,
      'User-Agent': 'ttr-ci',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (etag) headers['If-None-Match'] = etag;
    const signal = AbortSignal.timeout(20_000);
    const response = await fetchImpl(url, {
      headers,
      signal,
      redirect: 'manual',
    }).catch(() => {
      throw new Error('GitHub request failed in transport.');
    });
    if (downloadKind(new URL(url).pathname)) {
      return readDownload(url, response, fetchImpl, signal).catch(() => ({
        status: 502,
        headers: response.headers,
      }));
    }
    const body =
      response.status === 204
        ? null
        : response.ok
          ? await githubJson(response)
          : undefined;
    return { status: response.status, headers: response.headers, body };
  };
}

export function assertRepo(repo: string | undefined): string {
  if (
    !repo ||
    !REPO.test(repo) ||
    repo.split('/').some((part) => part === '.' || part === '..')
  )
    throw new Error(`Expected <owner/repo>, got ${repo ?? 'nothing'}`);
  return repo;
}

export function resolveSha(
  sha: string | undefined,
  revParse: (ref: string) => string = (ref) =>
    execFileSync('git', ['rev-parse', '--verify', `${ref}^{commit}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    })
): string {
  if (!sha) throw new Error('Expected a commit SHA');
  const lower = sha.toLowerCase();
  if (FULL_SHA.test(lower)) return lower;
  try {
    const resolved = revParse(sha).trim().toLowerCase();
    if (FULL_SHA.test(resolved)) return resolved;
  } catch {}
  throw new Error(
    `Cannot resolve ${sha} to a full commit SHA locally; pass all 40 hex characters`
  );
}

export interface WorkflowRun {
  id: number;
  name?: string | null;
  path?: string;
  event?: string;
  workflow_id?: number;
  head_sha?: string;
  head_branch?: string;
  display_title?: string;
  run_number?: number;
  run_started_at?: string;
  status?: string | null;
  conclusion?: string | null;
  run_attempt?: number;
  html_url?: string;
  created_at?: string;
  updated_at?: string;
}

export interface RunsPage {
  total_count?: number;
  workflow_runs?: WorkflowRun[];
}

export const RUNS_ACTIVE_TTL_MS = 20_000;
export const RUNS_DONE_TTL_MS = 120_000;
export const RATE_LIMIT_TTL_MS = 15_000;

export function runsTtl(body: unknown) {
  const shape = body as (RunsPage & WorkflowRun) | undefined;
  const runs = shape?.workflow_runs ?? (shape?.status ? [shape] : []);
  return runs.length > 0 && runs.every((run) => run.status === 'completed')
    ? RUNS_DONE_TTL_MS
    : RUNS_ACTIVE_TTL_MS;
}

export function cachedGithubGet<T>(
  cache: CiCache,
  url: string,
  ttl: (body: unknown) => number
) {
  const normalized = new URL(url);
  normalized.searchParams.sort();
  const canonical = normalized.href;
  return cache.get<T>(`GET:${canonical}`, canonical, { ttl });
}

export function fetchRun(
  cache: CiCache,
  origin: string,
  repo: string,
  runId: string,
  attempt?: string
) {
  return cachedGithubGet<WorkflowRun>(
    cache,
    `${origin}/repos/${repo}/actions/runs/${runId}${attempt ? `/attempts/${attempt}` : ''}`,
    runsTtl
  );
}

export async function fetchRunsForSha(
  cache: CiCache,
  repo: string,
  sha: string
) {
  const url = `${GITHUB_API}/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`;
  const first = await cachedGithubGet<RunsPage>(cache, url, runsTtl);
  const total = first.body.total_count ?? first.body.workflow_runs?.length ?? 0;
  if (first.stale || total <= (first.body.workflow_runs?.length ?? 0))
    return first;

  const runs = [...(first.body.workflow_runs ?? [])];
  for (let page = 2; page <= 4 && runs.length < total; page++) {
    const next = await cachedGithubGet<RunsPage>(
      cache,
      `${url}&page=${page}`,
      runsTtl
    );
    const batch = next.body.workflow_runs ?? [];
    if (next.stale || next.body.total_count !== total)
      return { ...next, body: { total_count: total, workflow_runs: runs } };
    const seen = new Set(runs.map((run) => run.id));
    if (batch.some((run) => seen.has(run.id))) break;
    runs.push(...batch);
    if (batch.length < 100) break;
  }
  return { ...first, body: { total_count: total, workflow_runs: runs } };
}

export async function fetchRateLimit(cache: CiCache) {
  const result = await cache.get<{
    resources?: Record<
      string,
      { limit: number; remaining: number; reset: number; used: number }
    >;
  }>('rate_limit', `${GITHUB_API}/rate_limit`, {
    free: true,
    ttl: () => RATE_LIMIT_TTL_MS,
  });
  const core = result.body.resources?.core;
  if (core && !result.stale && result.source !== 'cache')
    await cache.recordLedger({
      remaining: core.remaining,
      limit: core.limit,
      resetAt: core.reset * 1000,
    });
  return result;
}
