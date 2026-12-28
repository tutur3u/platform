export function requiresGrant({ mode, environment }) {
  return mode === 'enforce' && environment === 'production';
}

const claimDecisions = new Set([
  'granted',
  'superseded',
  'terminal',
  'held',
  'stopped',
  'wait',
]);

export function isClaimDecision(decision) {
  return claimDecisions.has(decision);
}

export function validGrantRef(grant) {
  return (
    typeof grant?.attemptId === 'string' &&
    grant.attemptId.length > 0 &&
    Number.isSafeInteger(grant.epoch) &&
    grant.epoch >= 1
  );
}

export function validGrant(grant, now) {
  return validGrantRef(grant) && Date.parse(grant.leaseDeadline) > now;
}

export function matchesProductionGrant(config, grant, id) {
  return (
    config.environment !== 'production' ||
    (grant.jobId === id &&
      grant.targetLockId === `${config.project}:production:default` &&
      grant.workerId === config.workerId)
  );
}

export function checkRequestBody({ attemptId, epoch, intent, recovery, env }) {
  const requireLatest =
    !recovery && intent?.operation !== 'rollback' && env.DC_RECOVERY !== 'true';
  return {
    grant: { attemptId, epoch },
    ...(intent && { satelliteWrite: intent }),
    ...(requireLatest && { requireLatest: true }),
  };
}

const knownCodes = new Set([
  'FORBIDDEN',
  'STOPPED',
  'UNAUTHORIZED',
  'BAD_EVENT',
  'BAD_REF',
  'BAD_REPOSITORY',
  'BAD_WORKFLOW',
  'BAD_SHA',
  'BAD_RELEASE_TAG',
  'TAG_REF_MISMATCH',
  'TAG_OBJECT_INVALID',
  'TAG_PEEL_LIMIT',
  'TAG_SHA_PREFIX_MISMATCH',
  'TAG_COMMIT_MISMATCH',
  'NOT_REACHABLE_FROM_MAIN',
  'RUN_MISMATCH',
  'LEASE_EXPIRED',
  'STALE_GRANT',
  'INVALID_STATE',
  'NOT_FOUND',
  'CAPACITY',
  'CONFLICT',
  'BUDGET_EXHAUSTED',
  'COORDINATOR_OFF',
  'NO_ID_TOKEN',
]);

function safeCode(value) {
  return knownCodes.has(value) ||
    (typeof value === 'string' &&
      /^GITHUB_API_(?:[1-5][0-9]{2}|ERROR|REDIRECT|MALFORMED)$/u.test(value))
    ? value
    : 'UNKNOWN';
}

// An unconfirmed reachability read precedes the write-intent transaction.
// Never replay a check after an ambiguous write or a definitive refusal.
export async function checkForwardLease({
  send,
  deadline,
  fenced,
  sleep,
  now = Date.now,
  log = console.error,
}) {
  const until = Math.min(deadline, now() + 25_000);
  for (let attempt = 1; ; attempt++) {
    const remaining = () => (fenced() ? 0 : until - now());
    if (!(remaining() > 0))
      throw new Error('Forward lease check fenced or expired');
    const response = await send({ remaining });
    if (response.ok) {
      if (!(remaining() > 0))
        throw new Error('Forward lease check fenced or expired');
      return response;
    }
    const { error, message, reachability, retryAfterSeconds } =
      response.body ?? {};
    const reason = safeCode(message);
    log(`Deploy coordinator check: ${safeCode(error)} (${reason})`);
    const delay = Number.isSafeInteger(retryAfterSeconds)
      ? retryAfterSeconds * 1000
      : 0;
    if (delay > 0 && !fenced() && now() + delay + 3000 >= until)
      log(
        `Deploy coordinator check: ${reason} asks for a ${retryAfterSeconds}s wait with ${Math.floor((until - now()) / 1000)}s left; refusing this release.`
      );
    if (
      attempt >= 3 ||
      response.status !== 403 ||
      error !== 'FORBIDDEN' ||
      reachability !== 'unconfirmed' ||
      response.incomplete ||
      !/^GITHUB_API_(?:ERROR|403|429|5[0-9]{2})$/u.test(reason) ||
      !Number.isSafeInteger(retryAfterSeconds) ||
      retryAfterSeconds < 1 ||
      !(now() + delay + 3000 < until) ||
      fenced()
    )
      return response;
    await sleep(delay);
    if (fenced() || now() + 3000 >= until) return response;
  }
}

// A heartbeat may extend the same grant but cannot replace its identity.
export function leaseDeadline({ deploymentId, grant }, renewal) {
  const original = Date.parse(grant.leaseDeadline);
  if (
    !validGrantRef(renewal) ||
    renewal.jobId !== deploymentId ||
    renewal.attemptId !== grant.attemptId ||
    renewal.epoch !== grant.epoch ||
    renewal.workerId !== grant.workerId ||
    renewal.targetLockId !== grant.targetLockId
  )
    return original;
  const next = Date.parse(renewal.leaseDeadline);
  return next > original ? next : original;
}
