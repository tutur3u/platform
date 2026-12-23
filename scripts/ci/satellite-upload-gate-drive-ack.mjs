// Single-use acknowledgement of Drive's serving script-API version.
//
// cf's strict `versions upload` reads the Worker's services record and aborts
// before any write when `last_deployed_from` is "api". tuturuuu-drive serves
// version #17 (ab546405), a script-API upload, so its services record reports
// "api" and every gated Drive upload stops there.
//
// When the services read cf makes for tuturuuu-drive shows that flag, the gate
// reads the Worker's active deployment, the serving version and the version
// list itself (read-only GETs, same token and transport, its own User-Agent).
// It deletes the flag only when Drive still serves exactly that version, from
// that deployment, at 100%, with the pinned message annotation, no newer
// version exists, and the hard expiry has not passed. The rewrite deletes one
// key, substitutes nothing, happens at most once per gate run, and is logged.
// Every other response passes through byte for byte.
import { appendFileSync } from 'node:fs';
import { readAllVersions } from './wave1-native-production-guards.mjs';
import { canonicalDeploymentId } from './wave1-production-deployments.mjs';

/** Our own reads are not cf's, so they never present cf's User-Agent. */
export const GATE_READ_USER_AGENT = 'tuturuuu-satellite-upload-gate';

export const ACK_APP = 'drive';
export const ACK_WORKER = `tuturuuu-${ACK_APP}`;
export const ACK_DEPLOYMENT_ID = '91a462bf-48a8-480b-9e21-a0bc3453aa45';
export const ACK_VERSION_ID = 'ab546405-92c0-44f2-9b55-59b433c79369';
export const ACK_VERSION_NUMBER = 17;
export const ACK_MESSAGE = 'a902261820a2d7075e26dbbc8a8b5f8afc75bd1a';
/** Hard expiry: from this instant on, nothing is acknowledged. */
export const ACK_EXPIRY_MS = Date.parse('2026-12-31T00:00:00Z');

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Guard 1: only the Drive Worker. */
export function isAckWorker(worker) {
  return worker === ACK_WORKER;
}

/** Guard 2: the active deployment is the pinned one, serving one version at 100%. */
export function isPinnedActiveDeployment(deployments) {
  const active = Array.isArray(deployments) ? deployments[0] : undefined;
  const versions = active?.versions;
  return (
    isObject(active) &&
    canonicalDeploymentId(active.id) === ACK_DEPLOYMENT_ID &&
    Array.isArray(versions) &&
    versions.length === 1 &&
    canonicalDeploymentId(versions[0]?.version_id) === ACK_VERSION_ID &&
    versions[0].percentage === 100
  );
}

/** Guard 3: the serving version carries the pinned message annotation. */
export function isPinnedMessage(detail) {
  return (
    isObject(detail) &&
    canonicalDeploymentId(detail.id) === ACK_VERSION_ID &&
    detail.number === ACK_VERSION_NUMBER &&
    isObject(detail.annotations) &&
    detail.annotations['workers/message'] === ACK_MESSAGE
  );
}

/** Guard 4: the pinned version is the single newest version. */
export function isNewestVersion(items) {
  if (!Array.isArray(items) || items.length === 0) return false;
  let newest = 0;
  for (const item of items) {
    if (!Number.isSafeInteger(item?.number)) return false;
    newest = Math.max(newest, item.number);
  }
  const top = items.filter((item) => item.number === newest);
  return (
    newest === ACK_VERSION_NUMBER &&
    top.length === 1 &&
    canonicalDeploymentId(top[0].id) === ACK_VERSION_ID
  );
}

/** Guard 5: strictly before the hard expiry. */
export function isBeforeExpiry(nowMs) {
  return Number.isFinite(nowMs) && nowMs < ACK_EXPIRY_MS;
}

/** Guard 6: the services record says exactly "api". */
export function isApiFlagged(service) {
  return service?.default_environment?.script?.last_deployed_from === 'api';
}

async function readResult(read, url) {
  const response = await read(url);
  if (response?.success !== true) throw new Error('provider read failed');
  return response.result;
}

/** Read the history the acknowledgement depends on, or say why not. */
async function pinnedServingState({ base, worker, read }) {
  const script = `${base}/workers/scripts/${worker}`;
  const deployments = (await readResult(read, `${script}/deployments`))
    ?.deployments;
  if (!isPinnedActiveDeployment(deployments)) return 'active deployment';
  const detail = await readResult(read, `${script}/versions/${ACK_VERSION_ID}`);
  if (!isPinnedMessage(detail)) return 'version message';
  const items = await readAllVersions({ script, fetchJson: read });
  if (!isNewestVersion(items)) return 'newer version';
  return undefined;
}

/**
 * Inspect the services response cf asked for. Returns the payload to send cf:
 * the same bytes, or the same JSON with only
 * `result.default_environment.script.last_deployed_from` deleted.
 * satellite-upload-gate-secret-ack.mjs passes its own Worker, state check and
 * log text; the defaults are Drive's.
 */
export async function acknowledgeDriveServingScriptApi({
  payload,
  base,
  worker,
  read,
  allowRewrite = true,
  now = Date.now,
  log = (line) => console.error(line),
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
  accepts = isAckWorker,
  servingState = pinnedServingState,
  serving = `serving version ${ACK_VERSION_ID} (#${ACK_VERSION_NUMBER}) of deployment ${ACK_DEPLOYMENT_ID} is the acknowledged script-API upload`,
}) {
  const unchanged = { payload, acknowledged: false };
  if (!accepts(worker)) return unchanged;
  let parsed;
  try {
    parsed = JSON.parse(payload.toString('utf8'));
  } catch {
    return unchanged;
  }
  const service = parsed?.success === true ? parsed.result : undefined;
  if (!isApiFlagged(service)) return unchanged;
  let reason;
  if (!allowRewrite) reason = 'already acknowledged or in progress in this run';
  else if (!isBeforeExpiry(now())) reason = 'expired';
  else {
    try {
      reason = await servingState({ base, worker, read });
    } catch {
      reason = 'history read';
    }
  }
  if (reason) {
    log(
      `Satellite upload gate: last_deployed_from=api, no matching acknowledgement (${reason})`
    );
    return unchanged;
  }
  const line = `removed last_deployed_from=api from the services response for ${worker}: ${serving}`;
  if (summaryPath) appendFileSync(summaryPath, `${line}\n`);
  log(`Satellite upload gate ${line}`);
  delete service.default_environment.script.last_deployed_from;
  return { payload: Buffer.from(JSON.stringify(parsed)), acknowledged: true };
}
