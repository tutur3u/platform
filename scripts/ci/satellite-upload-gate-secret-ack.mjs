// Single-use acknowledgements of serving versions a secret write made.
//
// A secret written through the script API leaves `last_deployed_from: "api"`
// on the Worker's services record, and cf's strict upload then aborts. For
// each Worker in PINNED_LINEAGES the gate deletes that flag under the rules of
// satellite-upload-gate-drive-ack.mjs (once per run, before the same hard
// expiry, everything else byte for byte), and only when its own reads prove
// that the Worker still runs its known build:
// - the active deployment is the pinned one and serves only the pinned version;
// - that version is the newest one;
// - its history is the reviewed one (pinned-secret-lineage.mjs).
import { lineageProblem, PINNED_LINEAGES } from './pinned-secret-lineage.mjs';
import { acknowledgeDriveServingScriptApi } from './satellite-upload-gate-drive-ack.mjs';
import { readAllVersions } from './wave1-native-production-guards.mjs';
import { canonicalDeploymentId } from './wave1-production-deployments.mjs';

function servesPinned(deployments, { deploymentId, versionId }) {
  const active = Array.isArray(deployments) ? deployments[0] : undefined;
  const versions = active?.versions;
  return (
    canonicalDeploymentId(active?.id) === deploymentId &&
    Array.isArray(versions) &&
    versions.length === 1 &&
    canonicalDeploymentId(versions[0]?.version_id) === versionId &&
    versions[0].percentage === 100
  );
}

/** Undefined when the reads prove the acknowledged state, else why not. */
async function secretServingState(lineage, { base, worker, read }) {
  const script = `${base}/workers/scripts/${worker}`;
  const result = async (url) => {
    const response = await read(url);
    if (response?.success !== true) throw new Error('provider read failed');
    return response.result;
  };
  const active = await result(`${script}/deployments`);
  if (!servesPinned(active?.deployments, lineage)) return 'active deployment';
  const items = await readAllVersions({ script, fetchJson: read });
  if (!items.every(({ number }) => Number.isSafeInteger(number)))
    return 'newer version';
  items.sort((a, b) => b.number - a.number);
  if (items[0]?.id !== lineage.versionId) return 'newer version';
  return lineageProblem({
    lineage,
    items,
    readVersion: (id) => result(`${script}/versions/${id}`),
  });
}

/** Drive's acknowledgement, or the pinned secret write of `worker`. */
export async function acknowledgeServingScriptApi(options) {
  const { worker } = options;
  if (!Object.hasOwn(PINNED_LINEAGES, worker))
    return acknowledgeDriveServingScriptApi(options);
  const lineage = PINNED_LINEAGES[worker];
  return acknowledgeDriveServingScriptApi({
    ...options,
    accepts: (name) => name === worker,
    servingState: (reads) => secretServingState(lineage, reads),
    serving: `serving version ${lineage.versionId} of deployment ${lineage.deploymentId} is the acknowledged secret write`,
  });
}
