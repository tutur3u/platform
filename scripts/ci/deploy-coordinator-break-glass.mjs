// Break-glass for a production deployment coordinator outage
// (apps/docs/build/devops/deployment-coordinator.mdx, "Break-glass").
//
// The variable DEPLOY_COORDINATOR_BREAK_GLASS lives on the affected project's
// production GitHub environment:
//   <BG-id>;<project>;<set time>;<expiry>;<approver: iris|desk>
// with both times in ISO-8601 UTC seconds. It is honoured only when the
// coordinator is unreachable by transport or answers 5xx, for the job's own
// project, before its expiry, for at most two hours from its set time, and
// never for a coordinator refusal.
export const BREAK_GLASS_MAX_MS = 2 * 60 * 60 * 1000;
export const BREAK_GLASS_RECONCILE_MS = 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

const isoSeconds = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

const TIME = String.raw`(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)`;
const FORMAT = new RegExp(
  `^(BG-[A-Za-z0-9][A-Za-z0-9._-]{2,62});([a-z0-9][a-z0-9-]{0,63});${TIME};${TIME};(iris|desk)$`
);

// Epoch milliseconds, or NaN for a time that does not exist.
const exactMs = (value) => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && isoSeconds(ms) === value ? ms : Number.NaN;
};

// Coordinator answers that are decisions, not outages. A 5xx that carries one
// of these (STOPPED answers 503) is still a refusal.
export function isRefusalCode(code) {
  const value = String(code ?? '');
  return (
    [
      'STOPPED',
      'CONFLICT',
      'BUDGET_EXHAUSTED',
      'UNAUTHORIZED',
      'FORBIDDEN',
      'STALE_GRANT',
    ].includes(value) ||
    value.startsWith('BAD_') ||
    value.startsWith('LEASE_')
  );
}

// Transport failure (no response) or a 5xx that is not a refusal. A missing
// runner ID token is a workflow defect, not a coordinator outage.
export function isCoordinatorOutage(response) {
  if (!response || response.ok) return false;
  const code = response.body?.error;
  if (isRefusalCode(code) || code === 'NO_ID_TOKEN') return false;
  return response.status === 0 || response.status >= 500;
}

export function parseBreakGlass(raw) {
  if (typeof raw !== 'string' || raw === '')
    return { ok: false, reason: 'BREAK_GLASS_NOT_SET' };
  const match = FORMAT.exec(raw);
  if (!match) return { ok: false, reason: 'BREAK_GLASS_MALFORMED' };
  const [, id, project, setAt, expiresAt, approver] = match;
  const setMs = exactMs(setAt);
  const expiresMs = exactMs(expiresAt);
  if (Number.isNaN(setMs) || Number.isNaN(expiresMs))
    return { ok: false, reason: 'BREAK_GLASS_MALFORMED' };
  return {
    ok: true,
    id,
    project,
    setAt,
    setMs,
    expiresAt,
    expiresMs,
    approver,
  };
}

// The two-hour limit runs from the set time, so re-reading the same variable
// later can never extend it.
function validateWindow(parsed, { project, nowMs }) {
  if (!parsed.ok) return parsed;
  if (parsed.project !== project)
    return { ok: false, reason: 'BREAK_GLASS_WRONG_PROJECT' };
  if (parsed.setMs - nowMs > CLOCK_SKEW_MS)
    return { ok: false, reason: 'BREAK_GLASS_SET_IN_FUTURE' };
  if (parsed.expiresMs <= nowMs)
    return { ok: false, reason: 'BREAK_GLASS_EXPIRED' };
  if (parsed.expiresMs - parsed.setMs > BREAK_GLASS_MAX_MS)
    return { ok: false, reason: 'BREAK_GLASS_EXPIRY_TOO_FAR' };
  return parsed;
}

export function authorizeBreakGlass({ raw, project, response, nowMs }) {
  if (!isCoordinatorOutage(response))
    return { ok: false, reason: 'BREAK_GLASS_NOT_APPLICABLE' };
  return validateWindow(parseBreakGlass(raw), { project, nowMs });
}

// Re-validates a use recorded at begin when the provider effect is about to
// start, so an expired window cannot cover a later effect.
export function confirmBreakGlass(record, { project, nowMs }) {
  const current = validateWindow(
    parseBreakGlass(
      `${record?.id};${record?.project};${record?.setAt};${record?.expiresAt};${record?.approver}`
    ),
    { project, nowMs }
  );
  return current;
}

const stateRecord = ({ id, project, setAt, expiresAt, approver }) => ({
  id,
  project,
  setAt,
  expiresAt,
  approver,
});

export function breakGlassUse(parsed, { reason, nowMs }) {
  return {
    ...stateRecord(parsed),
    usedAt: isoSeconds(nowMs),
    reason: String(reason),
  };
}

export function breakGlassAnnotation(record, config) {
  return `::error title=Deploy coordinator break-glass::${record.id} is bypassing the coordinator for ${config.project} (${config.environment}); reconcile into the coordinator within 1 hour of recovery and delete the variable.`;
}

export function breakGlassReceipt(record, config, env) {
  const usedMs = Date.parse(record.usedAt);
  return {
    breakGlassId: record.id,
    approver: record.approver,
    project: record.project,
    environment: config.environment,
    runId: env.GITHUB_RUN_ID || '',
    runAttempt: env.GITHUB_RUN_ATTEMPT || '',
    sha: env.GITHUB_SHA || '',
    outcome: config.jobStatus === 'success' ? 'succeeded' : 'failed',
    deployedVersion: config.artifact?.id ?? null,
    deploymentUrl: config.url,
    coordinatorDeploymentId: config.deploymentId || null,
    usedAt: record.usedAt,
    reason: record.reason,
    setAt: record.setAt,
    expiresAt: record.expiresAt,
    reconcileBy: isoSeconds(usedMs + BREAK_GLASS_RECONCILE_MS),
  };
}

export function breakGlassSummary(receipt) {
  return [
    `### Deploy coordinator break-glass ${receipt.breakGlassId}`,
    '',
    '| Field | Value |',
    '| --- | --- |',
    ...Object.entries(receipt).map(
      ([key, value]) => `| ${key} | ${String(value ?? '')} |`
    ),
    '',
  ].join('\n');
}
