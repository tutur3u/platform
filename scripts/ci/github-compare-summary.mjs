import { PublicationHistoryBudgetError } from './wave1-native-history-outcomes.mjs';
import { GitHubSecondaryRateLimit } from './wave1-native-history-transport.mjs';

export const compareResponseLimit = 1024 * 1024;
const timeoutMs = 15_000;
const sha = /^[a-f0-9]{40}$/u;
const compareRefs =
  /\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40}|main)\?per_page=1&page=2$/u;

export function compareUrl(repository, base, head) {
  return `https://api.github.com/repos/${repository}/compare/${base}...${head}?per_page=1&page=2`;
}

export class CompareResponseError extends Error {
  constructor(status, bytes, reason) {
    const http =
      Number.isInteger(status) && status >= 100 && status <= 599
        ? status
        : null;
    super(
      `GitHub compare failed (HTTP ${http ?? 'unknown'}, ${bytes} bytes): ${reason}`
    );
    this.status = http;
  }
}

export class CompareHttpError extends CompareResponseError {
  constructor(status) {
    super(status, 0, 'unexpected status');
  }
}

function validMergeBase(relation, base, head, merge) {
  if (typeof merge !== 'string' || !sha.test(merge)) return false;
  if (relation === 'ahead' || relation === 'identical') return merge === base;
  if (merge === base) return false;
  if (relation === 'behind') return head === 'main' || merge === head;
  return merge !== head;
}

// Every commit GitHub lists for a comparison is reachable from the head, and
// the merge base is an ancestor of it, so neither can be a child of the head.
// The base commit is exempt: a behind comparison has it descend from the head.
function childOfHead(commit, head) {
  const parents = commit?.parents;
  if (parents === undefined) return false;
  return !Array.isArray(parents) || parents.some((p) => p?.sha === head);
}

function validCommitPage({ commits, files }, total, base, head, merge) {
  // GitHub returns no file patches on page 2. The commit page is empty only
  // when the comparison has fewer than two head-side commits.
  if (!Array.isArray(commits) || commits.length !== Number(total > 1))
    return false;
  if (files !== undefined && (!Array.isArray(files) || files.length))
    return false;
  if (!commits.length) return true;
  const commit = commits[0]?.sha;
  if (
    typeof commit !== 'string' ||
    !sha.test(commit) ||
    commit === base ||
    commit === merge
  )
    return false;
  if (head === 'main') return true;
  if (childOfHead(commits[0], head)) return false;
  // GitHub lists commits oldest first, so the head is the last commit. Page 2
  // holds it exactly when the comparison has two commits, and an intermediate
  // commit otherwise.
  if (total === 2) return commit === head;
  return commit !== head;
}

function validSummary(data, url) {
  const refs = compareRefs.exec(url);
  if (!refs || !data || typeof data !== 'object' || Array.isArray(data))
    return false;
  const [, base, head] = refs;
  const {
    status,
    ahead_by: ahead,
    behind_by: behind,
    total_commits: total,
  } = data;
  if (
    !Number.isSafeInteger(ahead) ||
    ahead < 0 ||
    !Number.isSafeInteger(behind) ||
    behind < 0 ||
    total !== ahead
  )
    return false;
  if ('message' in data || 'errors' in data || 'error' in data) return false;
  const expected = ['identical', 'ahead', 'behind', 'diverged'][
    Number(ahead > 0) + 2 * Number(behind > 0)
  ];
  if (
    status !== expected ||
    (head !== 'main' && (base === head) !== (status === 'identical'))
  )
    return false;
  const merge = data.merge_base_commit?.sha;
  if (head !== 'main' && childOfHead(data.merge_base_commit, head))
    return false;
  return (
    data.base_commit?.sha === base &&
    validMergeBase(status, base, head, merge) &&
    validCommitPage(data, total, base, head, merge)
  );
}

async function readSummary({ status, headers, body, redirected }, url, signal) {
  if (status !== 200) throw new CompareHttpError(status);
  if (redirected || headers.has('content-range'))
    throw new CompareResponseError(status, 0, 'partial response or redirect');
  const encoding = headers.get('content-encoding');
  if (encoding !== null && encoding.toLowerCase() !== 'identity')
    throw new CompareResponseError(status, 0, 'unsupported content encoding');
  const declared = headers.get('content-length');
  if (
    declared !== null &&
    (!/^\d+$/u.test(declared) || Number(declared) > compareResponseLimit)
  )
    throw new CompareResponseError(
      status,
      0,
      'Control-plane response exceeded budget'
    );
  if (!body) throw new CompareResponseError(status, 0, 'missing body');

  let size = 0;
  let complete = false;
  const chunks = [];
  let reader;
  try {
    reader = body.getReader();
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done === true) {
        if (value !== undefined)
          throw new CompareResponseError(
            status,
            size,
            'invalid body completion'
          );
        complete = true;
        break;
      }
      if (!(value instanceof Uint8Array))
        throw new CompareResponseError(status, size, 'invalid body chunk');
      size += value.byteLength;
      if (size > compareResponseLimit)
        throw new CompareResponseError(
          status,
          size,
          'Control-plane response exceeded budget'
        );
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof CompareResponseError) throw error;
    throw new CompareResponseError(status, size, 'incomplete body stream');
  } finally {
    if (reader) {
      if (!complete) await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  if (declared !== null && size !== Number(declared))
    throw new CompareResponseError(status, size, 'body length mismatch');

  let data;
  try {
    data = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    );
  } catch {
    throw new CompareResponseError(status, size, 'invalid JSON or UTF-8');
  }
  // An empty page and pagination links do not establish ancestry. Require the
  // complete comparison-wide summary and bind it to the single requested page.
  if (!validSummary(data, url))
    throw new CompareResponseError(
      status,
      size,
      'Invalid GitHub compare summary'
    );
  return data;
}

export async function readGitHubCompare(
  url,
  { token, fetcher = fetch, signal } = {}
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
  let response;
  try {
    response = await fetcher(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'Accept-Encoding': 'identity',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: 'error',
      signal: requestSignal,
    });
  } catch (error) {
    if (
      error instanceof PublicationHistoryBudgetError ||
      error instanceof GitHubSecondaryRateLimit
    )
      throw error;
    throw new CompareResponseError(null, 0, 'request failed');
  }
  try {
    return await readSummary(response, url, requestSignal);
  } catch (error) {
    if (error instanceof CompareResponseError) throw error;
    throw new CompareResponseError(response?.status, 0, 'invalid response');
  } finally {
    if (response && !response.bodyUsed) {
      try {
        await response.body?.cancel();
      } catch {
        // Keep cleanup errors out of release diagnostics.
      }
    }
  }
}
