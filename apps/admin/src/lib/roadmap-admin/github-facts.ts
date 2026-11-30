/**
 * Pull request and commit facts for the curated roadmap, read in batches
 * through the GitHub GraphQL API (one query per BATCH_SIZE pull requests or
 * commits). GraphQL needs a token, so without GITHUB_TOKEN the caller gets
 * `unavailable` and shows curated fallback statuses. Framework-free: fetch,
 * token and timeout are injected.
 */

import { boundedFetch, readBoundedJson } from '../production-status/aggregate';

export const ROADMAP_REPO_OWNER = 'tutur3u';
export const ROADMAP_REPO_NAME = 'platform';
export const GRAPHQL_URL = 'https://api.github.com/graphql';
export const BATCH_SIZE = 50;
/** One deadline per batch, covering the request and the streamed body. */
export const GRAPHQL_TIMEOUT_MS = 15_000;
/** A 50-alias batch is about 25 KB; anything far larger is not a batch. */
export const MAX_GRAPHQL_BYTES = 1024 * 1024;
/** Batches in flight at once; GitHub throttles bursts of parallel queries. */
export const MAX_CONCURRENT_BATCHES = 4;
const SHA = /^[0-9a-f]{40}$/;

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

export interface PullFact {
  number: number;
  title: string;
  state: 'open' | 'merged' | 'closed';
  draft: boolean;
  approved: boolean;
  createdAt: string | null;
  mergedAt: string | null;
  author: string | null;
  url: string;
}

export interface CommitFact {
  sha: string;
  at: string;
}

export type GitHubFacts =
  | { state: 'unavailable'; reason: 'no_token' | 'request_failed' }
  | { state: 'ok'; pulls: PullFact[]; commits: CommitFact[] };

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += size)
    out.push(items.slice(index, index + size));
  return out;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const text = (value: unknown) =>
  typeof value === 'string' && value.length > 0 ? value : null;

export const pullAlias = (number: number) => `p${number}`;
export const commitAlias = (sha: string) => `c${sha}`;

export function pullQuery(numbers: readonly number[]) {
  const fields = numbers
    .map(
      (number) =>
        `${pullAlias(number)}: pullRequest(number: ${number}) { number title state isDraft createdAt mergedAt reviewDecision url author { login } }`
    )
    .join('\n');
  return `query { repository(owner: "${ROADMAP_REPO_OWNER}", name: "${ROADMAP_REPO_NAME}") {\n${fields}\n} }`;
}

export function commitQuery(shas: readonly string[]) {
  const fields = shas
    .map(
      (sha) =>
        `${commitAlias(sha)}: object(oid: "${sha}") { ... on Commit { oid committedDate } }`
    )
    .join('\n');
  return `query { repository(owner: "${ROADMAP_REPO_OWNER}", name: "${ROADMAP_REPO_NAME}") {\n${fields}\n} }`;
}

export function parsePull(value: unknown): PullFact | null {
  const pr = record(value);
  if (!pr || typeof pr.number !== 'number') return null;
  const rawState = text(pr.state);
  const state =
    rawState === 'MERGED'
      ? 'merged'
      : rawState === 'OPEN'
        ? 'open'
        : rawState === 'CLOSED'
          ? 'closed'
          : null;
  const url = text(pr.url);
  if (!state || !url) return null;
  return {
    number: pr.number,
    title: text(pr.title) ?? '',
    state,
    draft: pr.isDraft === true,
    approved: pr.reviewDecision === 'APPROVED',
    createdAt: text(pr.createdAt),
    mergedAt: state === 'merged' ? text(pr.mergedAt) : null,
    author: text(record(pr.author)?.login),
    url,
  };
}

/**
 * The usable part of one GraphQL batch, or null when the batch must count as
 * failed. GitHub answers HTTP 200 with partial `data` plus `errors` when a
 * query runs out of resources, so errors fail closed: the only accepted
 * error is NOT_FOUND on one of this batch's own aliases (a deleted pull
 * request or an unknown commit) whose value is null. Only the batch's own
 * aliases are read back.
 */
export function acceptBatch(
  body: unknown,
  aliases: readonly string[]
): Record<string, unknown> | null {
  const root = record(body);
  const repository = record(record(root?.data)?.repository);
  if (!root || !repository) return null;
  const expected = new Set(aliases);
  if (root.errors !== undefined) {
    if (!Array.isArray(root.errors)) return null;
    for (const raw of root.errors) {
      const error = record(raw);
      const path = error?.path;
      const alias =
        Array.isArray(path) && path.length === 2 && path[0] === 'repository'
          ? path[1]
          : null;
      if (
        error?.type !== 'NOT_FOUND' ||
        typeof alias !== 'string' ||
        !expected.has(alias) ||
        repository[alias] !== null
      )
        return null;
    }
  }
  return Object.fromEntries(
    aliases.flatMap((alias) =>
      repository[alias] === undefined ? [] : [[alias, repository[alias]]]
    )
  );
}

/**
 * One GraphQL batch. The token goes only in the Authorization header of a
 * POST to the fixed GRAPHQL_URL; redirects are never followed. The deadline
 * covers streaming the body, which is capped at MAX_GRAPHQL_BYTES.
 */
function graphql(
  fetcher: Fetcher,
  token: string,
  query: string,
  aliases: readonly string[],
  timeoutMs: number
): Promise<Record<string, unknown> | null> {
  return boundedFetch(
    fetcher,
    GRAPHQL_URL,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ query }),
      cache: 'no-store',
      redirect: 'manual',
    },
    timeoutMs,
    async (response, controller) => {
      if (!response.ok) return null;
      return acceptBatch(
        await readBoundedJson(response, controller, MAX_GRAPHQL_BYTES),
        aliases
      );
    }
  );
}

/** Runs tasks with at most `limit` in flight; results keep task order. */
async function runPool<T>(
  tasks: readonly (() => Promise<T>)[],
  limit: number
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const index = next;
      next += 1;
      results[index] = await (tasks[index] as () => Promise<T>)();
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(limit, tasks.length) }, worker)
  );
  return results;
}

/**
 * Facts for every curated pull request and cited commit. Batches run a few
 * at a time; a failed batch fails the whole read, so the page never mixes
 * live and missing facts silently.
 */
export async function fetchRoadmapFacts(options: {
  fetcher: Fetcher;
  token: string | null | undefined;
  pulls: readonly number[];
  commits: readonly string[];
  timeoutMs?: number;
}): Promise<GitHubFacts> {
  const token = options.token?.trim();
  if (!token) return { state: 'unavailable', reason: 'no_token' };
  const timeout = options.timeoutMs ?? GRAPHQL_TIMEOUT_MS;
  const numbers = [...new Set(options.pulls)].filter(
    (number) => Number.isInteger(number) && number > 0
  );
  const shas = [...new Set(options.commits)].filter((sha) => SHA.test(sha));
  const pullChunks = chunk(numbers, BATCH_SIZE);
  const tasks = [
    ...pullChunks.map(
      (batch) => () =>
        graphql(
          options.fetcher,
          token,
          pullQuery(batch),
          batch.map(pullAlias),
          timeout
        )
    ),
    ...chunk(shas, BATCH_SIZE).map(
      (batch) => () =>
        graphql(
          options.fetcher,
          token,
          commitQuery(batch),
          batch.map(commitAlias),
          timeout
        )
    ),
  ];
  const results = await runPool(tasks, MAX_CONCURRENT_BATCHES);
  const pullBatches = results.slice(0, pullChunks.length);
  const commitBatches = results.slice(pullChunks.length);
  if ([...pullBatches, ...commitBatches].some((batch) => batch === null))
    return { state: 'unavailable', reason: 'request_failed' };
  const pulls = pullBatches.flatMap((batch) =>
    Object.values(batch ?? {}).flatMap((value) => {
      const pull = parsePull(value);
      return pull ? [pull] : [];
    })
  );
  const commits = commitBatches.flatMap((batch) =>
    Object.values(batch ?? {}).flatMap((value) => {
      const commit = record(value);
      const sha = text(commit?.oid);
      const at = text(commit?.committedDate);
      return sha && at && SHA.test(sha) ? [{ sha, at }] : [];
    })
  );
  return { state: 'ok', pulls, commits };
}
