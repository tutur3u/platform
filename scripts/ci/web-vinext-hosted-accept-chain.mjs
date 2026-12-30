import assert from 'node:assert/strict';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import {
  assertSettingsProjection,
  MESSAGE,
  SECRET_SOURCE,
  TAG,
  UUID,
} from './web-vinext-hosted-candidate.mjs';
import {
  assertLatestSource,
  LEFTOVER_ACCEPT_REFUSED,
  leftoverSealRunIds,
  MAX_LEFTOVER_CHAIN,
  moduleDifference,
  READ_FAILURES,
  sealedVersionModules,
  versionModuleDigests,
} from './web-vinext-hosted-accept.mjs';
import { sameUploader } from './web-vinext-hosted-leftover.mjs';
import {
  resolveChainReceipts,
  restoredByHand,
} from './web-vinext-hosted-restored-chain.mjs';
import { errorCategory } from './web-vinext-hosted-log.mjs';
import { verifySealedFamily } from './web-vinext-sealed-artifact.mjs';
import {
  contains,
  REPOSITORY,
  runTitle,
} from './web-vinext-sealed-provenance.mjs';

export const LEFTOVER_SEAL_REFUSED = 'Leftover seal refused';
export const CHAIN_CHECKS = Object.freeze([
  'named',
  'contiguous',
  'latest',
  'undeployed',
  'sameUploader',
  'settingsProjection',
  'sealTag',
  'buildMessage',
  'moduleBytes',
  'createdInWindow',
]);
const LEFTOVER_SEALS_DIR = 'leftover-seals';
const SEAL_SHA = /^Web vinext families ([0-9a-f]{40})$/u;
const MESSAGE_SHA = / ([0-9a-f]{40})$/u;

/**
 * Downloads and verifies every seal named in `leftover_seal_run_ids` through
 * the attested provenance path, in this job. Each seal's sha must be an
 * ancestor of (or equal to) the production head being published, and the seal
 * run's `created_at` comes from that verified Actions read. Any failure,
 * including an expired or non-attesting seal artifact, stops the run.
 *
 * The dispatch seal (`seal_run_id`) is never implied: a chain element built
 * from it is proven only when its run ID is also listed here, and then goes
 * through this same verification into its own directory.
 */
export function prepareLeftoverSeals(runIds, { sha, directory, gh, verify }) {
  if (runIds.length === 0) return {};
  const api = `repos/${REPOSITORY}`;
  const leftoverSeals = runIds.map((runId) => {
    const title = gh(['api', `${api}/actions/runs/${runId}`])?.display_title;
    const sealSha = SEAL_SHA.exec(title ?? '')?.[1];
    assert.ok(sealSha && title === runTitle(sealSha), LEFTOVER_SEAL_REFUSED);
    const { receipt, run } = verify({
      runId,
      sha: sealSha,
      outDir: join(directory, LEFTOVER_SEALS_DIR, runId),
      requireExactRunHead: true,
      historical: true,
      gh,
    });
    assert.ok(
      contains(gh(['api', `${api}/compare/${sealSha}...${sha}`])) &&
        String(run?.id) === runId &&
        typeof run.created_at === 'string' &&
        Number.isFinite(Date.parse(run.created_at)),
      LEFTOVER_SEAL_REFUSED
    );
    const families = Object.fromEntries(
      Object.entries(receipt?.families ?? {}).map(([family, entry]) => [
        family,
        entry?.sealSha256,
      ])
    );
    return { runId, sha: sealSha, createdAt: run.created_at, families };
  });
  assert.equal(
    new Set(leftoverSeals.map((seal) => seal.sha)).size,
    leftoverSeals.length,
    LEFTOVER_SEAL_REFUSED
  );
  return { leftoverSeals };
}

/**
 * Re-verifies each prepared leftover seal's family directories in the publish
 * step and returns them as targets. The prepared list must name exactly the
 * run IDs admitted from `env` for the plan's families, in order, and each
 * digest must be unchanged.
 */
export function loadLeftoverSeals(plan, directory, env) {
  const families = (plan?.targets ?? []).map((target) => target.family);
  const runIds = leftoverSealRunIds(env, families);
  if (runIds.length === 0) return undefined;
  const prepared = plan?.leftoverSeals;
  assert.ok(
    Array.isArray(prepared) &&
      isDeepStrictEqual(
        prepared.map((seal) => seal?.runId),
        runIds
      ),
    'Prepared leftover seals changed'
  );
  return readPreparedSeals(prepared, directory);
}

export function readPreparedSeals(prepared, directory) {
  return prepared.map(({ runId, sha, createdAt, families }) => ({
    runId,
    sha,
    createdAt,
    targets: Object.fromEntries(
      Object.entries(families).map(([family, digest]) => {
        const dir = join(
          directory,
          LEFTOVER_SEALS_DIR,
          runId,
          'sealed',
          family
        );
        const { seal, sealSha256 } = verifySealedFamily(dir, sha, {
          expectedFamily: family,
        });
        assert.equal(
          sealSha256,
          digest,
          'Prepared leftover seal digest changed'
        );
        return [family, { family, seal, digest }];
      })
    ),
  }));
}

const time = (value) =>
  typeof value === 'string' ? Date.parse(value) : Number.NaN;

/** The named seal whose sha the element's build message names, if any. */
export function elementSeal(element, seals) {
  const named = MESSAGE_SHA.exec(element?.annotations?.[MESSAGE] ?? '')?.[1];
  if (!named || !Array.isArray(seals)) return undefined;
  return seals.find((seal) => seal?.sha === named);
}

const expectedFor = (element, family, seals) => {
  const target = elementSeal(element, seals)?.targets?.[family];
  return target ? sealedVersionModules(target) : undefined;
};

/**
 * Every fixed check a named leftover chain must pass. `chain` lists the named
 * version ids bottom to top and `elements` their provider reads, in order.
 */
export function leftoverChainChecks({
  chain,
  family,
  current,
  projected,
  elements = [],
  projections = [],
  history,
  recent,
  seals,
  liveModules,
  runStartedAt,
}) {
  const ids = Array.isArray(chain) ? chain : [];
  const items = Array.isArray(recent?.items) ? recent.items : undefined;
  const full =
    ids.length > 0 &&
    elements.length === ids.length &&
    elements.every((element) => element && typeof element === 'object');
  const every = (check) => full && elements.every(check);
  const servingNumber = current?.number;
  const created = [current, ...elements].map((v) =>
    time(v?.metadata?.created_on)
  );
  const checks = {
    named:
      ids.length > 0 &&
      ids.length <= MAX_LEFTOVER_CHAIN &&
      ids.every((id) => UUID.test(id ?? '')) &&
      new Set(ids).size === ids.length &&
      !ids.includes(current?.id) &&
      every((element, index) => element.id === ids[index]),
    contiguous:
      Number.isSafeInteger(servingNumber) &&
      every((element, index) => element.number === servingNumber + index + 1),
    latest:
      ids.length > 0 &&
      projected?.id === ids.at(-1) &&
      isDeepStrictEqual(
        items?.map((item) => item?.id),
        [...ids].reverse().concat(current?.id)
      ),
    undeployed:
      ids.length > 0 &&
      Array.isArray(history) &&
      history.length > 0 &&
      history.every(
        (deployment) =>
          Array.isArray(deployment?.versions) &&
          deployment.versions.every((entry) => !ids.includes(entry?.version_id))
      ),
    sameUploader: every(
      (element) => Boolean(current) && sameUploader(element, current)
    ),
    settingsProjection:
      projections.length === ids.length &&
      every((_, index) => projections[index] === true),
    sealTag: every((element) => {
      const digest = elementSeal(element, seals)?.targets?.[family]?.digest;
      return (
        typeof digest === 'string' && element.annotations?.[TAG] === digest
      );
    }),
    buildMessage: every((element) => {
      const sha = elementSeal(element, seals)?.sha;
      return (
        typeof sha === 'string' &&
        element.annotations?.[MESSAGE] === `vinext ${family} ${sha}`
      );
    }),
    moduleBytes: every((element, index) => {
      const expected = expectedFor(element, family, seals);
      return (
        Object.keys(expected ?? {}).length > 0 &&
        liveModules?.[index] !== undefined &&
        isDeepStrictEqual(liveModules[index], expected)
      );
    }),
    createdInWindow: every((element, index) => {
      const sealRun = time(elementSeal(element, seals)?.createdAt);
      const own = created[index + 1];
      return (
        Number.isFinite(sealRun) &&
        Number.isFinite(own) &&
        created[index] < own &&
        sealRun <= own &&
        own <= time(runStartedAt)
      );
    }),
  };
  return checks;
}

export const acceptsLeftoverChain = (checks) =>
  CHAIN_CHECKS.every((name) => checks?.[name] === true);

function projects(element, context, latest) {
  try {
    assertSettingsProjection({ ...context, projected: element, latest });
    return true;
  } catch {
    return false;
  }
}

/** Resolve every listed version against its own publish receipt before
 * handing the same provider reads to the manual chain verifier. */
async function receiptChain(options, count) {
  const { current, projected, failedReceipts } = options;
  assert.ok(
    count <= MAX_LEFTOVER_CHAIN && failedReceipts?.loadSeals,
    SECRET_SOURCE
  );
  const recent = await options.recent(count + 1);
  const ids = recent?.items?.map((item) => item?.id);
  assert.ok(
    ids?.length === count + 1 &&
      ids[0] === projected.id &&
      ids.at(-1) === current.id &&
      ids.every((id) => typeof id === 'string' && UUID.test(id)) &&
      new Set(ids).size === ids.length,
    SECRET_SOURCE
  );
  const chain = ids.slice(0, -1).reverse();
  const elements = [];
  for (const id of chain) elements.push(await options.readVersion(id));
  const { matches, restores, remaining } = await resolveChainReceipts(
    options,
    elements
  );
  const runs = matches.map((receipt) => String(receipt.runIdentity));
  assert.ok(new Set(runs).size === count, SECRET_SOURCE);
  const { seals, window } = failedReceipts.loadSeals(matches);
  // Only the fully proven rollback prefix may be consumed. All other
  // deployments (including 0% stages) still disqualify an inactive upload.
  const evidence = await verifyChain(
    { ...options, history: remaining },
    chain,
    seals,
    window,
    elements
  );
  if (restores.length) {
    evidence.restores = restores;
    evidence.checks.noOtherDeployments = evidence.checks.undeployed;
    delete evidence.checks.undeployed;
  }
  return { ...evidence, publishRuns: runs };
}

export async function assertLeftoverSource(options) {
  const { named, leftoverSeals, failedReceipts, projected, current } = options;
  // The full chain proof covers several uploads, a listed cut-off run and a
  // restore by hand. The shorter proof below knows none of them.
  const above = named === undefined && projected.id !== current.id;
  if (
    above &&
    (options.interrupted ||
      projected.number > current.number + 1 ||
      restoredByHand(options.history))
  )
    return receiptChain(options, projected.number - current.number);
  if (leftoverSeals === undefined || named === undefined)
    return assertLatestSource({
      ...options,
      failedReceipts: failedReceipts?.load ?? failedReceipts,
    });
  return verifyChain(
    options,
    String(named).split('+'),
    leftoverSeals,
    options.window
  );
}

/**
 * No version may intervene between serving and the top. Every upload must
 * preserve serving's settings and match its own attested seal byte for byte.
 * Re-list after seal resolution so a newer upload invalidates the proof.
 */
async function verifyChain(options, chain, leftoverSeals, window, elements) {
  const { target, current, projected, history } = options;
  const { family } = target;
  const context = {
    family,
    current,
    currentSha: options.currentSha,
    settings: options.settings,
    scriptSettings: options.scriptSettings,
  };
  const proof = {
    chain,
    family,
    current,
    projected,
    history,
    seals: leftoverSeals,
    runStartedAt: window?.runStartedAt,
    elements: elements ?? [],
    projections: [],
  };
  let phase = 'versions';
  try {
    if (!elements) {
      for (const id of chain)
        proof.elements.push(await options.readVersion(id));
    }
    // assertSettingsProjection runs assertCandidate against serving.
    // Only the top element is the latest upload the public settings project.
    proof.projections = proof.elements.map((element) =>
      projects(element, context, element.id === chain.at(-1))
    );
    phase = 'recent';
    proof.recent = await options.recent(chain.length + 1);
    const structural = leftoverChainChecks(proof);
    if (
      CHAIN_CHECKS.every((name) => name === 'moduleBytes' || structural[name])
    ) {
      phase = 'modules';
      const live = [];
      for (const id of chain)
        live.push(versionModuleDigests(await options.readModules(id), id));
      proof.liveModules = live;
    }
  } catch (error) {
    // An unreadable version, listing or module set leaves its check unproven.
    console.warn(
      `Vinext ${family}: leftover chain ${phase} read unavailable (${errorCategory(error, READ_FAILURES)})`
    );
  }
  const checks = leftoverChainChecks(proof);
  const seals = chain.map((_, index) =>
    elementSeal(proof.elements[index], leftoverSeals)
  );
  const evidence = {
    version: chain.at(-1),
    chain,
    accepted: acceptsLeftoverChain(checks),
    checks,
    seals: seals.map((seal) => seal?.runId ?? null),
    window: {
      servingCreatedOn: current?.metadata?.created_on ?? null,
      createdOn: chain.map(
        (_, index) => proof.elements[index]?.metadata?.created_on ?? null
      ),
      sealRunCreatedAt: seals.map((seal) => seal?.createdAt ?? null),
      runStartedAt: window?.runStartedAt ?? null,
    },
    modules: chain.map((_, index) =>
      moduleDifference(
        expectedFor(proof.elements[index], family, leftoverSeals),
        proof.liveModules?.[index]
      )
    ),
  };
  if (!evidence.accepted) {
    throw Object.assign(new Error(LEFTOVER_ACCEPT_REFUSED), {
      leftoverAcceptance: evidence,
    });
  }
  return evidence;
}
