export const compareResponseLimit = 1024 * 1024;
const timeoutMs = 15_000;

export function compareUrl(repository, base, head) {
  return `https://api.github.com/repos/${repository}/compare/${base}...${head}?per_page=1&page=2`;
}

export class CompareHttpError extends Error {
  constructor(status) {
    super(`GitHub compare failed with HTTP ${status}`);
    this.status = status;
  }
}

async function readSummary({ status, headers, body }) {
  if (status !== 200) throw new CompareHttpError(status);
  if (headers.has('content-range'))
    throw new Error('GitHub compare returned a partial response');
  const declared = headers.get('content-length');
  if (
    declared !== null &&
    (!/^\d+$/u.test(declared) || Number(declared) > compareResponseLimit)
  )
    throw new Error('Control-plane response exceeded budget');
  if (!body) throw new Error('GitHub compare response has no body');

  let size = 0;
  const chunks = [];
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > compareResponseLimit)
      throw new Error('Control-plane response exceeded budget');
    chunks.push(chunk);
  }
  const data = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  );
  const { status: relation, ahead_by: ahead, behind_by: behind } = data ?? {};
  const countsValid =
    Number.isSafeInteger(ahead) &&
    ahead >= 0 &&
    Number.isSafeInteger(behind) &&
    behind >= 0;
  const expected =
    ahead > 0
      ? behind > 0
        ? 'diverged'
        : 'ahead'
      : behind > 0
        ? 'behind'
        : 'identical';
  // These fields describe the complete comparison, even when page 2 has no commits
  // or links to other pages. An API error or inconsistent summary cannot prove ancestry.
  if (
    !countsValid ||
    relation !== expected ||
    'message' in data ||
    'errors' in data ||
    'error' in data
  )
    throw new Error('Invalid GitHub compare summary');
  return data;
}

export async function readGitHubCompare(
  url,
  { token, fetcher = fetch, signal } = {}
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetcher(url, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    redirect: 'error',
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  });
  try {
    return await readSummary(response);
  } finally {
    if (!response.bodyUsed) await response.body?.cancel();
  }
}
