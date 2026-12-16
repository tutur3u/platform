import { pathToFileURL } from 'node:url';

export const COORDINATOR_ORIGIN = 'https://deploy.tuturuuu.com';
export const DATABASE_PRODUCTION_PATH =
  '/v1/projects/database/environments/production';
export const OPERATOR_ACTOR = 'iris-ruling-20261216';
export const ALLOWED_REPOSITORY = 'tutur3u/platform';
export const ALLOWED_REF = 'refs/heads/main';
export const ALLOWED_EVENT = 'workflow_dispatch';
export const REQUEST_TIMEOUT_MS = 10_000;

export const PROTECTED_STOP_REASON_TERMS = Object.freeze([
  'GH-1292',
  'backup',
  'PITR',
  'incident',
  'security',
  'keyguard',
]);

const NON_NEGATIVE_INTEGER = /^(?:0|[1-9][0-9]*)$/u;

function redactToken(text, token) {
  const safe = String(text ?? '');
  if (!token) return safe;
  return safe.split(token).join('[REDACTED]');
}

export function findProtectedStopReasonTerm(reason) {
  if (typeof reason !== 'string' || reason.length === 0) return null;
  const lower = reason.toLowerCase();
  for (const term of PROTECTED_STOP_REASON_TERMS) {
    if (lower.includes(term.toLowerCase())) return term;
  }
  return null;
}

export function extractStateFields(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    throw new Error('Coordinator snapshot payload is not an object');
  }
  const meta = snapshot.meta;
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new Error('Coordinator snapshot is missing meta object');
  }
  if (typeof meta.stopped !== 'boolean') {
    throw new Error('Coordinator snapshot meta.stopped must be boolean');
  }
  if (!Number.isSafeInteger(meta.stopRevision) || meta.stopRevision < 0) {
    throw new Error(
      'Coordinator snapshot meta.stopRevision must be a non-negative integer'
    );
  }
  if (meta.stopReason !== null && typeof meta.stopReason !== 'string') {
    throw new Error(
      'Coordinator snapshot meta.stopReason must be string or null'
    );
  }
  if (meta.stoppedBy !== null && typeof meta.stoppedBy !== 'string') {
    throw new Error(
      'Coordinator snapshot meta.stoppedBy must be string or null'
    );
  }
  return {
    stopped: meta.stopped,
    stopRevision: meta.stopRevision,
    stopReason: meta.stopReason,
    stoppedBy: meta.stoppedBy,
  };
}

function parseExpectedRevision(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!NON_NEGATIVE_INTEGER.test(trimmed)) {
    throw new Error(
      'expected_revision is required and must be a non-negative integer for action=resume'
    );
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error('expected_revision exceeds safe integer bounds');
  }
  return parsed;
}

async function requestCoordinator({
  origin,
  path,
  method,
  token,
  fetchImpl,
  body,
}) {
  let response;
  try {
    response = await fetchImpl(`${origin}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Deploy-Actor': OPERATOR_ACTOR,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (caught) {
    const detail = caught instanceof Error ? caught.message : String(caught);
    throw new Error(
      `Coordinator ${method} ${path} failed: ${redactToken(detail, token)}`
    );
  }

  let parsed = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const code =
      parsed && typeof parsed === 'object' && typeof parsed.error === 'string'
        ? redactToken(parsed.error, token)
        : `HTTP_${response.status}`;
    throw new Error(
      `Coordinator ${method} ${path} returned ${response.status} (${code})`
    );
  }

  if (parsed === null || typeof parsed !== 'object') {
    throw new Error(`Coordinator ${method} ${path} returned non-JSON response`);
  }

  return parsed;
}

export async function runCoordinatorDbProductionState({
  env = process.env,
  fetchImpl = globalThis.fetch,
  origin = COORDINATOR_ORIGIN,
  writeStdout = (line) => process.stdout.write(`${line}\n`),
} = {}) {
  if (env.GITHUB_REPOSITORY !== ALLOWED_REPOSITORY) {
    throw new Error(
      `Refusing execution outside ${ALLOWED_REPOSITORY} (got ${env.GITHUB_REPOSITORY || 'unset'})`
    );
  }
  if (env.GITHUB_EVENT_NAME !== ALLOWED_EVENT) {
    throw new Error(
      `Refusing execution for event ${env.GITHUB_EVENT_NAME || 'unset'}; only ${ALLOWED_EVENT} is allowed`
    );
  }
  if (env.GITHUB_REF !== ALLOWED_REF) {
    throw new Error(
      `Refusing execution on ref ${env.GITHUB_REF || 'unset'}; only ${ALLOWED_REF} is allowed`
    );
  }

  const action = String(env.ACTION ?? '').trim();
  if (action !== 'read' && action !== 'resume') {
    throw new Error(
      `Invalid ACTION "${action || 'unset'}"; expected "read" or "resume"`
    );
  }

  const token = String(env.DEPLOY_COORDINATOR_OPERATOR_TOKEN ?? '').trim();
  if (!token) {
    throw new Error('Missing DEPLOY_COORDINATOR_OPERATOR_TOKEN');
  }

  const expectedRevision =
    action === 'resume' ? parseExpectedRevision(env.EXPECTED_REVISION) : null;

  const currentSnapshot = await requestCoordinator({
    origin,
    path: DATABASE_PRODUCTION_PATH,
    method: 'GET',
    token,
    fetchImpl,
  });
  const current = extractStateFields(currentSnapshot);

  if (action === 'read') {
    writeStdout(JSON.stringify(current));
    return current;
  }

  if (!current.stopped) {
    throw new Error(
      `Refusing resume: database:production is already unstopped (stopRevision=${current.stopRevision})`
    );
  }

  if (current.stopRevision !== expectedRevision) {
    throw new Error(
      `Refusing resume: stopRevision mismatch (observed=${current.stopRevision}, expected=${expectedRevision})`
    );
  }

  const blockedTerm = findProtectedStopReasonTerm(current.stopReason);
  if (blockedTerm !== null) {
    throw new Error(
      `Refusing resume: stopReason matches protected keyword "${blockedTerm}"`
    );
  }

  await requestCoordinator({
    origin,
    path: `${DATABASE_PRODUCTION_PATH}/resume`,
    method: 'POST',
    token,
    fetchImpl,
    body: {},
  });

  const readbackSnapshot = await requestCoordinator({
    origin,
    path: DATABASE_PRODUCTION_PATH,
    method: 'GET',
    token,
    fetchImpl,
  });
  const after = extractStateFields(readbackSnapshot);
  writeStdout(JSON.stringify(after));

  if (after.stopped !== false) {
    throw new Error(
      `Resume verification failed: database:production readback still reports stopped=true (stopRevision=${after.stopRevision})`
    );
  }

  return after;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runCoordinatorDbProductionState().catch((caught) => {
    const token = String(
      process.env.DEPLOY_COORDINATOR_OPERATOR_TOKEN ?? ''
    ).trim();
    const message = caught instanceof Error ? caught.message : String(caught);
    process.stderr.write(`${redactToken(message, token)}\n`);
    process.exit(1);
  });
}
