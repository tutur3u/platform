import assert from 'node:assert/strict';

// The fence's GitHub reads run while a provider write waits on them, so one
// throttled, failing or dropped answer should not refuse a valid release. A
// 5xx, a 403/429 that GitHub marks as rate limited, or a rejected request
// (other than the attempt's own timeout) is retried, at most three attempts
// per read. Every read and pause of one checkCurrentProduction call shares
// one GITHUB_FENCE_BUDGET_MS deadline equal to the old 10 s bound of a single
// unretried read, so no path's GitHub time grows. The main path, which makes
// several reads, is tighter than before; it refuses before any write. That
// time is outside FENCE_MS in serving-workers-deadline.mjs, as before. Any other
// answer, an unreadable body, or a wait past the deadline refuses with the
// HTTP status or error code only. Refs and compares are re-read, never
// cached.
const GITHUB_READ_ATTEMPTS = 3;
const GITHUB_FENCE_BUDGET_MS = 10_000;
const GITHUB_BACKOFF_MS = [1_000, 3_000];
const GITHUB_READ_TIMEOUT_MS = 10_000;
// A retry starts only if at least this much of the deadline remains after it.
const GITHUB_MIN_ATTEMPT_MS = 1_000;

export function githubRetryDelay(response, attempt, now = Date.now()) {
  const { status, headers } = response;
  if (status >= 500 && status <= 599) return GITHUB_BACKOFF_MS[attempt] ?? null;
  if (status !== 403 && status !== 429) return null;
  const retryAfter = headers.get('retry-after');
  if (retryAfter !== null && /^[0-9]{1,5}$/u.test(retryAfter.trim()))
    return Math.max(Number(retryAfter.trim()) * 1_000, 1_000);
  if (headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (Number.isFinite(reset)) return Math.max(reset * 1_000 - now, 1_000);
    return GITHUB_BACKOFF_MS[attempt] ?? null;
  }
  return null;
}

function isRateLimited(response) {
  return (
    (response.status === 403 || response.status === 429) &&
    githubRetryDelay(response, 0, 0) !== null
  );
}

/** A request error named by its code only: no URL, header or body. */
function requestErrorCode(error) {
  const code = error?.cause?.code ?? error?.code;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/u.test(code)
    ? code
    : String(error?.name ?? 'Error')
        .replace(/[^A-Za-z]/gu, '')
        .slice(0, 40);
}

export function githubDeadline(now = Date.now) {
  return now() + GITHUB_FENCE_BUDGET_MS;
}

export async function githubRead(
  fetcher,
  url,
  init,
  label,
  {
    sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    now = Date.now,
    deadlineAt = githubDeadline(now),
  } = {}
) {
  for (let attempt = 0; ; attempt++) {
    const attempts = `${attempt + 1} attempt${attempt ? 's' : ''}`;
    const remaining = deadlineAt - now();
    assert.ok(remaining > 0, `${label}: GitHub read budget spent`);
    // A fresh per-attempt bound inside the shared deadline.
    const timeout = AbortSignal.timeout(
      Math.min(GITHUB_READ_TIMEOUT_MS, remaining)
    );
    let response;
    let delay = null;
    let failure;
    try {
      response = await fetcher(url, { ...init, signal: timeout });
    } catch (error) {
      if (timeout.aborted) throw error;
      failure = `request failed (${requestErrorCode(error)})`;
      delay = GITHUB_BACKOFF_MS[attempt] ?? null;
    }
    if (response) {
      if (response.ok) {
        try {
          return await response.json();
        } catch (error) {
          if (timeout.aborted) throw error;
          // A JSON parse error quotes the body: refuse with fixed text.
          assert.fail(
            `${label}: GitHub answered an unreadable body after ${attempts}`
          );
        }
      }
      await response.body?.cancel().catch(() => {});
      failure = `GitHub answered HTTP ${response.status}${isRateLimited(response) ? ' (rate limited)' : ''}`;
      delay = githubRetryDelay(response, attempt, now());
    }
    if (
      attempt + 1 >= GITHUB_READ_ATTEMPTS ||
      delay === null ||
      now() + delay + GITHUB_MIN_ATTEMPT_MS > deadlineAt
    )
      assert.fail(`${label}: ${failure} after ${attempts}`);
    await sleep(delay);
  }
}
