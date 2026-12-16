import { fetchWithoutRedirect } from './no-redirect-fetch';
import { type GithubClaims, parseReleaseTagRef } from './oidc';

const REPOSITORY = 'tutur3u/platform';
const SHA = /^[a-f0-9]{40}$/u;
const MAX_TAG_PEEL = 3;
const CACHE_TTL_MS = 5 * 60_000;
const MAX_CACHE_ENTRIES = 256;

const verifiedCache = new Map<string, number>();

export function resetReachabilityCacheForTests(): void {
  verifiedCache.clear();
}

export type MainReachabilityResult =
  | { ok: true }
  | { ok: false; reason: string };

export type VerifyMainReachabilityOptions = {
  claims: GithubClaims;
  fetcher?: typeof fetch;
  token?: string;
  now?: () => number;
};

async function githubJson(
  path: string,
  fetcher: typeof fetch,
  token?: string
): Promise<
  { ok: true; data: Record<string, unknown> } | { ok: false; reason: string }
> {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'tuturuuu-deploy-coordinator',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchWithoutRedirect(
      fetcher,
      `https://api.github.com/repos/${REPOSITORY}/${path}`,
      { headers, signal: AbortSignal.timeout(8_000) }
    );
    if (!response) return { ok: false, reason: 'GITHUB_API_REDIRECT' };
    if (!response.ok)
      return { ok: false, reason: `GITHUB_API_${response.status}` };
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, reason: 'GITHUB_API_MALFORMED' };
    }
    return { ok: true, data: data as Record<string, unknown> };
  } catch {
    return { ok: false, reason: 'GITHUB_API_ERROR' };
  }
}

async function resolveTagCommit(
  tagName: string,
  expectedRef: string,
  fetcher: typeof fetch,
  token?: string
): Promise<{ ok: true; sha: string } | { ok: false; reason: string }> {
  const refResult = await githubJson(`git/ref/tags/${tagName}`, fetcher, token);
  if (!refResult.ok) return refResult;
  if (refResult.data.ref !== expectedRef) {
    return { ok: false, reason: 'TAG_REF_MISMATCH' };
  }
  let object = refResult.data.object as
    | { type?: unknown; sha?: unknown }
    | undefined;
  for (let hop = 0; hop < MAX_TAG_PEEL; hop++) {
    if (
      object?.type === 'commit' &&
      typeof object.sha === 'string' &&
      SHA.test(object.sha)
    ) {
      return { ok: true, sha: object.sha };
    }
    if (
      object?.type !== 'tag' ||
      typeof object.sha !== 'string' ||
      !SHA.test(object.sha)
    ) {
      return { ok: false, reason: 'TAG_OBJECT_INVALID' };
    }
    const peeled = await githubJson(`git/tags/${object.sha}`, fetcher, token);
    if (!peeled.ok) return peeled;
    object = peeled.data.object as
      | { type?: unknown; sha?: unknown }
      | undefined;
  }
  return { ok: false, reason: 'TAG_PEEL_LIMIT' };
}

function isCompareReachableFromMain(
  data: Record<string, unknown>,
  base: string
): boolean {
  if ('message' in data || 'errors' in data || 'error' in data) return false;
  const ahead = data.ahead_by;
  const behind = data.behind_by;
  const total = data.total_commits;
  if (
    typeof ahead !== 'number' ||
    !Number.isSafeInteger(ahead) ||
    ahead < 0 ||
    behind !== 0 ||
    total !== ahead
  ) {
    return false;
  }
  const expectedStatus = ahead === 0 ? 'identical' : 'ahead';
  if (data.status !== expectedStatus) return false;
  const baseCommit = (data.base_commit as { sha?: unknown } | undefined)?.sha;
  const mergeBase = (data.merge_base_commit as { sha?: unknown } | undefined)
    ?.sha;
  if (baseCommit !== base || mergeBase !== base) return false;
  return true;
}

function rememberVerified(key: string, at: number): void {
  if (verifiedCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = verifiedCache.keys().next().value;
    if (oldest !== undefined) verifiedCache.delete(oldest);
  }
  verifiedCache.set(key, at + CACHE_TTL_MS);
}

export async function verifyProductionMainReachability({
  claims,
  fetcher = fetch,
  token,
  now = Date.now,
}: VerifyMainReachabilityOptions): Promise<MainReachabilityResult> {
  if (claims.repository !== REPOSITORY) {
    return { ok: false, reason: 'BAD_REPOSITORY' };
  }
  if (!SHA.test(claims.sha)) {
    return { ok: false, reason: 'BAD_SHA' };
  }

  const cacheKey = `${claims.ref}\0${claims.sha}`;
  const currentTime = now();
  const expiresAt = verifiedCache.get(cacheKey);
  if (expiresAt !== undefined) {
    if (expiresAt > currentTime) return { ok: true };
    verifiedCache.delete(cacheKey);
  }

  if (claims.ref.startsWith('refs/tags/release/')) {
    const parsed = parseReleaseTagRef(claims.ref);
    if (!parsed) return { ok: false, reason: 'BAD_RELEASE_TAG' };
    if (!claims.sha.startsWith(parsed.sha12)) {
      return { ok: false, reason: 'TAG_SHA_PREFIX_MISMATCH' };
    }
    const resolved = await resolveTagCommit(
      parsed.tagName,
      claims.ref,
      fetcher,
      token
    );
    if (!resolved.ok) return resolved;
    if (resolved.sha !== claims.sha) {
      return { ok: false, reason: 'TAG_COMMIT_MISMATCH' };
    }
  } else if (claims.ref !== 'refs/heads/main') {
    return { ok: false, reason: 'BAD_REF' };
  }

  const compare = await githubJson(
    `compare/${claims.sha}...heads/main?per_page=1&page=2`,
    fetcher,
    token
  );
  if (!compare.ok) return compare;
  if (!isCompareReachableFromMain(compare.data, claims.sha)) {
    return { ok: false, reason: 'NOT_REACHABLE_FROM_MAIN' };
  }
  rememberVerified(cacheKey, currentTime);
  return { ok: true };
}

export async function verifyCommitDescendsFrom({
  baseSha,
  headSha,
  fetcher = fetch,
  token,
  now = Date.now,
}: {
  baseSha: string;
  headSha: string;
  fetcher?: typeof fetch;
  token?: string;
  now?: () => number;
}): Promise<MainReachabilityResult> {
  if (!SHA.test(baseSha) || !SHA.test(headSha)) {
    return { ok: false, reason: 'BAD_SHA' };
  }
  if (baseSha === headSha) return { ok: true };
  const cacheKey = `ancestor\0${baseSha}\0${headSha}`;
  const currentTime = now();
  const expiresAt = verifiedCache.get(cacheKey);
  if (expiresAt !== undefined) {
    if (expiresAt > currentTime) return { ok: true };
    verifiedCache.delete(cacheKey);
  }
  const compare = await githubJson(
    `compare/${baseSha}...${headSha}?per_page=1&page=2`,
    fetcher,
    token
  );
  if (!compare.ok) return compare;
  if (
    !isCompareReachableFromMain(compare.data, baseSha) ||
    compare.data.status !== 'ahead'
  ) {
    return { ok: false, reason: 'NOT_DESCENDANT' };
  }
  rememberVerified(cacheKey, currentTime);
  return { ok: true };
}
