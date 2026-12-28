// Asks the coordinator to confirm release ancestry with the job's own GitHub
// token, and waits for GitHub when it cannot answer. Nothing here turns an
// unconfirmed answer into an accepted one: the last refusal is returned as is.
export const ANCESTRY_TOKEN_HEADER = 'X-GitHub-Read-Token';
export const ANCESTRY_LIMITS = {
  // Unconfirmed answers accepted before refusing: one question, two retries.
  tries: 3,
  // Elapsed time spent on unconfirmed answers, requests included.
  totalMs: 15 * 60_000,
  // Kept free for the request after a wait: the OIDC token and the coordinator
  // call each try three times for up to 15 seconds.
  requestReserveMs: 2 * 60_000,
};
const TOKEN_ORIGIN = 'https://deploy.tuturuuu.com';
// Their release jobs hold deployments: write; that token must not leave the
// job, so the coordinator asks GitHub anonymously for them.
export const ANONYMOUS_ANCESTRY_PROJECTS = new Set(['tasks', 'mastermind']);

// A dispatched release tag is checked for reachability from main when it
// registers and before each forward write. Its job opts in through the action's
// release-read-token input, and DC_RELEASE_READ_TOKEN on a step that runs the
// checks itself. Only jobs with a read-only token may set either.
const isReleaseTagDispatch = (env) =>
  env.DC_RELEASE_READ_TOKEN === 'true' &&
  env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
  env.GITHUB_REF?.startsWith('refs/tags/release/') === true;

// The coordinator asks GitHub for a forward production compare-and-set and for
// a dispatched release tag.
export function ancestryHeaders({ env, config, cas }) {
  const token = env.GH_TOKEN;
  if (
    !token ||
    config.origin !== TOKEN_ORIGIN ||
    config.environment !== 'production' ||
    (cas?.ancestryProof?.status !== 'ahead' && !isReleaseTagDispatch(env)) ||
    ANONYMOUS_ANCESTRY_PROJECTS.has(config.project)
  )
    return {};
  return { [ANCESTRY_TOKEN_HEADER]: token };
}

// Terminal output from a response must stay on one line, so it can never start a
// GitHub workflow command.
export const oneLine = (text) =>
  String(text)
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .slice(0, 500);

export const isAncestryUnconfirmed = (response) =>
  response.body?.ancestry === 'unconfirmed';

function describeGithub({ message, github }) {
  const count = (value) => (Number.isSafeInteger(value) ? value : 'unknown');
  const reset = Date.parse(github?.resetAt ?? '');
  return (
    `GitHub did not confirm ancestry (${/^[A-Z0-9_]{1,40}$/u.test(message ?? '') ? message : 'no reason given'}; ` +
    `${github?.authenticated === true ? 'with' : 'without'} a token, ` +
    `limit ${count(github?.limit)}, remaining ${count(github?.remaining)}, ` +
    `resets ${Number.isFinite(reset) ? new Date(reset).toISOString() : 'unknown'})`
  );
}

// One budget covers every registration and claim in a release attempt. Time
// spent waiting for the lane does not count against it.
export function createAncestryRetry({ now, sleep, log }) {
  let unconfirmed = 0;
  let spentMs = 0;
  return async function confirmed(send, deadline = Infinity) {
    const started = now();
    let asked = false;
    for (;;) {
      const response = await send();
      const elapsedMs = asked ? now() - started : 0;
      if (!isAncestryUnconfirmed(response)) {
        spentMs += elapsedMs;
        return response;
      }
      asked = true;
      unconfirmed += 1;
      const reason = describeGithub(response.body);
      const seconds = response.body.retryAfterSeconds;
      const waitMs =
        Number.isSafeInteger(seconds) && seconds > 0 ? seconds * 1000 : null;
      const budgetMs =
        ANCESTRY_LIMITS.totalMs -
        ANCESTRY_LIMITS.requestReserveMs -
        spentMs -
        (now() - started);
      if (
        waitMs === null ||
        unconfirmed >= ANCESTRY_LIMITS.tries ||
        waitMs > budgetMs ||
        now() + waitMs > deadline
      ) {
        log(`Deploy coordinator: ${reason}; refusing this release.`);
        return response;
      }
      log(
        `Deploy coordinator: ${reason}; asking again in ${seconds}s (try ${unconfirmed + 1} of ${ANCESTRY_LIMITS.tries}).`
      );
      await sleep(waitMs);
    }
  };
}
