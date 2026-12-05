// Pull request reads and readiness checks for the release gate and watcher.
export const DEFAULT_QUIET_MINUTES = 5;
const SUCCESSFUL_CONCLUSIONS = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

export function splitRepo(repo) {
  const [owner, name, extra] = repo.split('/');
  if (!owner || !name || extra) {
    throw new Error(`Invalid repo "${repo}". Expected owner/name.`);
  }
  return { name, owner };
}

export function runJson(run, command, args) {
  return JSON.parse(run(command, args));
}

export function getPr(run, { pr, repo }) {
  return runJson(run, 'gh', [
    'pr',
    'view',
    pr,
    '--repo',
    repo,
    '--json',
    'comments,headRefOid,mergeable,reviewDecision,reviews,state,statusCheckRollup,updatedAt',
  ]);
}

const THREAD_QUERY = `
query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved isOutdated }
      }
    }
  }
}
`;

export function getThreadCounts(run, { pr, repo }) {
  if (!/^[1-9][0-9]*$/u.test(String(pr)))
    throw new Error('Invalid review thread PR number');
  const { owner, name } = splitRepo(repo);
  const counts = {
    total: 0,
    resolved: 0,
    unresolved: 0,
    outdated: 0,
    active_unresolved: 0,
  };
  const cursors = new Set();
  const ids = new Set();
  let cursor;
  for (;;) {
    const response = runJson(run, 'gh', [
      'api',
      'graphql',
      '-f',
      `query=${THREAD_QUERY}`,
      '-f',
      `owner=${owner}`,
      '-f',
      `repo=${name}`,
      '-F',
      `number=${pr}`,
      ...(cursor ? ['-f', `cursor=${cursor}`] : []),
    ]);
    const threads = response?.data?.repository?.pullRequest?.reviewThreads;
    const errors = response?.errors;
    if (
      (errors != null && (!Array.isArray(errors) || errors.length > 0)) ||
      !Array.isArray(threads?.nodes) ||
      typeof threads.pageInfo?.hasNextPage !== 'boolean'
    )
      throw new Error('GitHub returned incomplete PR review threads');
    for (const thread of threads.nodes) {
      if (
        typeof thread?.id !== 'string' ||
        !thread.id ||
        ids.has(thread.id) ||
        typeof thread.isResolved !== 'boolean' ||
        typeof thread.isOutdated !== 'boolean'
      )
        throw new Error('Invalid PR review thread');
      ids.add(thread.id);
      counts.total += 1;
      if (thread.isResolved) counts.resolved += 1;
      else counts.unresolved += 1;
      if (thread.isOutdated) counts.outdated += 1;
      if (!thread.isResolved && !thread.isOutdated)
        counts.active_unresolved += 1;
    }
    if (!threads.pageInfo.hasNextPage) return counts;
    cursor = threads.pageInfo.endCursor;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor))
      throw new Error('GitHub returned an invalid review thread page cursor');
    cursors.add(cursor);
  }
}

export function getRateLimit(run) {
  const payload = runJson(run, 'gh', ['api', 'rate_limit']);
  return {
    core: payload.resources?.core?.remaining ?? payload.rate?.remaining,
    graphql: payload.resources?.graphql?.remaining,
  };
}

export function checkState(check) {
  return `${check.status ?? 'UNKNOWN'}:${check.conclusion ?? ''}`;
}

export function summarizeChecks(checks = []) {
  const groups = new Map();
  for (const check of checks) {
    if (!check.name) continue;
    const state = checkState(check);
    groups.set(state, (groups.get(state) ?? 0) + 1);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([state, count]) => `${state}=${count}`)
    .join(', ');
}

export function failedChecks(checks = []) {
  return checks.filter((check) => {
    if (!check.name || check.status !== 'COMPLETED') return false;
    return !SUCCESSFUL_CONCLUSIONS.has(check.conclusion);
  });
}

export function hasPendingChecks(checks = []) {
  return checks.some((check) => check.name && check.status !== 'COMPLETED');
}

export function latestCommentTime(prData) {
  const times = [];
  for (const comment of prData.comments ?? []) {
    if (comment.createdAt) times.push(comment.createdAt);
    if (comment.updatedAt) times.push(comment.updatedAt);
  }
  for (const review of prData.reviews ?? []) {
    if (review.submittedAt) times.push(review.submittedAt);
  }

  if (times.length === 0) return null;
  return new Date(Math.max(...times.map((time) => new Date(time).getTime())));
}

export function evaluatePrState(prData, threadCounts, nowMs, quietMs) {
  const checks = prData.statusCheckRollup ?? [];
  const failures = failedChecks(checks);
  const latestComment = latestCommentTime(prData);
  const quietForMs = latestComment
    ? nowMs - latestComment.getTime()
    : Number.POSITIVE_INFINITY;
  const activeThreads = threadCounts.active_unresolved ?? 0;
  const pendingChecks = hasPendingChecks(checks);
  const summary = [
    `sha=${prData.headRefOid?.slice(0, 12) ?? 'unknown'}`,
    `checks=${summarizeChecks(checks) || 'none'}`,
    `activeThreads=${activeThreads}`,
    `quietMinutes=${Math.floor(quietForMs / 60000)}`,
    `mergeable=${prData.mergeable ?? 'UNKNOWN'}`,
    `reviewDecision=${prData.reviewDecision || 'none'}`,
  ].join(' | ');

  return {
    activeThreads,
    failures,
    pendingChecks,
    quietForMs,
    ready:
      failures.length === 0 &&
      activeThreads === 0 &&
      !pendingChecks &&
      quietForMs >= quietMs,
    summary,
  };
}
