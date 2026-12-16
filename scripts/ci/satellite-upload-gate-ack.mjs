// Single-use acknowledgement of one gated script-API write (IRI-804).
//
// Until the gate forwarded cf's User-Agent, Cloudflare recorded a gated cf
// upload as a script-API write (`last_deployed_from: "api"`). cf's strict
// `versions upload` then refuses every later upload in CI, before any write.
// When the services read cf makes shows that flag, the gate reads the Worker's
// version and deployment history itself (read-only, same token, its own
// User-Agent). It removes the flag only when the last script change is
// provably one of our publishers' own undeployed version uploads. The
// rewrite deletes one key, substitutes nothing, happens at most once per gate
// run, and is logged. Every other response passes through byte for byte.
import { appendFileSync } from 'node:fs';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import {
  readAllDeployments,
  readAllVersions,
} from './wave1-native-production-guards.mjs';
import { canonicalDeploymentId } from './wave1-production-deployments.mjs';

/** Our own reads are not cf's, so they never present cf's User-Agent. */
export const GATE_READ_USER_AGENT = 'tuturuuu-satellite-upload-gate';

const SOURCE_SHA = /^[0-9a-f]{40}$/u;
const ARTIFACT_DIGEST = /^[0-9a-f]{64}$/u;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;
const VERSION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const PUBLISHER_ANNOTATIONS = new Set([
  'workers/message',
  'workers/tag',
  'workers/triggered_by',
]);

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The `--message` our gated publishers pass: the bare source SHA (Wave 1,
 * Tasks) or `<app> <sha>` for this Worker's own app (serving, satellite).
 */
export function isPublisherMessage(message, worker) {
  if (typeof message !== 'string') return false;
  if (SOURCE_SHA.test(message)) return true;
  const [app, sha, ...rest] = message.split(' ');
  return (
    rest.length === 0 &&
    SOURCE_SHA.test(sha ?? '') &&
    (`tuturuuu-${app}` === worker ||
      (Object.hasOwn(SERVING_WORKERS, app) &&
        SERVING_WORKERS[app].worker === worker))
  );
}

/**
 * The services read cf makes before a strict upload, flagged as last changed
 * by a script-API write at one consistent instant.
 */
export function isFlaggedService(service, worker) {
  const environment = service?.default_environment;
  const script = environment?.script;
  return (
    service?.id === worker &&
    script?.last_deployed_from === 'api' &&
    TIMESTAMP.test(service.modified_on) &&
    environment.modified_on === service.modified_on &&
    script.modified_on === service.modified_on
  );
}

/**
 * The newest version is one of our publishers' own uploads, it is the
 * Worker's last script change (`created_on` equals the services
 * `modified_on`), no deployment has ever named it, and it was made after the
 * active deployment.
 */
export function isAcknowledgeableVersion({
  worker,
  modifiedOn,
  newest,
  detail,
  version,
  deployments,
}) {
  const annotations = detail?.annotations;
  const active = Array.isArray(deployments) ? deployments[0] : undefined;
  return (
    VERSION_ID.test(canonicalDeploymentId(newest?.id)) &&
    Number.isSafeInteger(newest.number) &&
    detail?.id === newest.id &&
    detail.number === newest.number &&
    version?.id === newest.id &&
    version.number === newest.number &&
    version.source === 'api' &&
    version.created_on === modifiedOn &&
    isObject(annotations) &&
    Object.keys(annotations).every((key) => PUBLISHER_ANNOTATIONS.has(key)) &&
    annotations['workers/triggered_by'] === 'version_upload' &&
    isPublisherMessage(annotations['workers/message'], worker) &&
    (!Object.hasOwn(annotations, 'workers/tag') ||
      ARTIFACT_DIGEST.test(annotations['workers/tag'])) &&
    Array.isArray(deployments) &&
    deployments.every(
      (deployment) =>
        Array.isArray(deployment?.versions) &&
        deployment.versions.every(
          (entry) =>
            typeof entry?.version_id === 'string' &&
            canonicalDeploymentId(entry.version_id) !==
              canonicalDeploymentId(newest.id)
        )
    ) &&
    TIMESTAMP.test(active?.created_on) &&
    Date.parse(active.created_on) < Date.parse(modifiedOn)
  );
}

async function readResult(read, url) {
  const response = await read(url);
  if (response?.success !== true) throw new Error('provider read failed');
  return response.result;
}

/** Read the history the acknowledgement depends on, or say why not. */
async function acknowledgeableWrite({ base, worker, modifiedOn, read }) {
  const script = `${base}/workers/scripts/${worker}`;
  const items = await readAllVersions({ script, fetchJson: read });
  let newest;
  for (const item of items) {
    if (!Number.isSafeInteger(item.number)) return { reason: 'version list' };
    if (newest && item.number === newest.number)
      return { reason: 'version list' };
    if (!newest || item.number > newest.number) newest = item;
  }
  if (!newest) return { reason: 'version list' };
  const id = canonicalDeploymentId(newest.id);
  const detail = await readResult(read, `${script}/versions/${id}`);
  const version = await readResult(
    read,
    `${base}/workers/workers/${worker}/versions/${id}`
  );
  const deployments = await readAllDeployments({ script, fetchJson: read });
  return isAcknowledgeableVersion({
    worker,
    modifiedOn,
    newest,
    detail,
    version,
    deployments,
  })
    ? { versionId: newest.id, number: newest.number }
    : { reason: 'version history' };
}

/**
 * Inspect the services response cf asked for. Returns the payload to send cf:
 * the same bytes, or the same JSON with only
 * `result.default_environment.script.last_deployed_from` deleted. Throws when
 * the payload does not parse, so the gate refuses it.
 */
export async function acknowledgeGatedScriptApiWrite({
  payload,
  base,
  worker,
  read,
  allowRewrite = true,
  log = (line) => console.error(line),
  summaryPath = process.env.GITHUB_STEP_SUMMARY,
}) {
  const parsed = JSON.parse(payload.toString('utf8'));
  const service = parsed?.success === true ? parsed.result : undefined;
  if (service?.default_environment?.script?.last_deployed_from !== 'api')
    return { payload, acknowledged: false };
  let outcome;
  if (!allowRewrite) outcome = { reason: 'already acknowledged in this run' };
  else if (!isFlaggedService(service, worker)) outcome = { reason: 'service' };
  else {
    try {
      outcome = await acknowledgeableWrite({
        base,
        worker,
        modifiedOn: service.modified_on,
        read,
      });
    } catch {
      outcome = { reason: 'history read' };
    }
  }
  if (outcome.reason) {
    log(
      `Satellite upload gate: last_deployed_from=api, no matching acknowledgement (${outcome.reason})`
    );
    return { payload, acknowledged: false };
  }
  const line = `acknowledged reviewed script-API write ${outcome.versionId} (#${outcome.number}) @ ${service.modified_on} on ${worker}`;
  // The step summary is part of the audit trail: without it, no rewrite.
  if (summaryPath) appendFileSync(summaryPath, `${line}\n`);
  log(`Satellite upload gate ${line}`);
  delete service.default_environment.script.last_deployed_from;
  return { payload: Buffer.from(JSON.stringify(parsed)), acknowledged: true };
}
