// Inactive candidate verification for wave-1 native production preflight.
// A failed publish that rolled back leaves its uploaded version inactive in
// Cloudflare's version inventory while the preimage remains active at 100%.
// Preflight accepts such an inactive candidate only when it is proven by the
// rolled-back receipt, carries exact upload provenance (message, tag,
// triggered_by), serves no traffic, and matches the active version's or
// current admitted publication config's bindings, runtime, and script
// resources. Secret binding values cannot be read back from Cloudflare; only
// secret names and types are compared.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import {
  canonicalDeploymentId,
  UUID_PATTERN,
} from './wave1-production-deployments.mjs';
import { assertNeverStagedEvidence } from './wave1-never-staged.mjs';
import { resolvedInactiveVersionIds } from './wave1-native-production-resolution.mjs';
import {
  fingerprintPattern,
  isMinimizedReceipt,
  receiptHasModuleParity,
  receiptMatchesSplit,
  receiptVersionKey,
  receiptWasNeverStaged,
} from './wave1-native-publication-receipt.mjs';

export const MESSAGE = 'workers/message';
export const TAG = 'workers/tag';
export const TRIGGER = 'workers/triggered_by';
const SHA_PATTERN = /^[a-f0-9]{40}$/u;
const DIGEST_PATTERN = /^[a-f0-9]{64}$/u;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

// Restored receipt states where uploaded modules were already verified before
// staging or traffic switch. Module mismatches never qualify; a module read
// failure qualifies only as never staged (see wave1-never-staged.mjs), proven
// again here from the current deployment listing.
const VERIFIED_RESTORED_STATES = new Set([
  'rolled-back',
  'smoke-failed',
  'stage-failed',
  'switch-failed',
]);

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function bindingMap(list) {
  assert.ok(Array.isArray(list), 'Version bindings must be a list');
  const map = Object.create(null);
  for (const binding of list) {
    assert.ok(
      isPlainObject(binding) &&
        typeof binding.name === 'string' &&
        binding.name.length > 0,
      'Malformed version binding'
    );
    assert.ok(!Object.hasOwn(map, binding.name), 'Duplicate bindings');
    map[binding.name] = binding;
  }
  return map;
}

function normalizeBinding(binding) {
  if (
    binding.type === 'service' &&
    Object.hasOwn(binding, 'environment') &&
    (binding.environment === undefined ||
      binding.environment === null ||
      binding.environment === 'production')
  ) {
    const { environment: _environment, ...rest } = binding;
    return rest;
  }
  return binding;
}

function normalizedBindingMap(list) {
  const raw = bindingMap(list);
  const map = Object.create(null);
  for (const [name, binding] of Object.entries(raw)) {
    map[name] = normalizeBinding(binding);
  }
  return map;
}

function assertExpectedConfigShape(expectedConfig) {
  assert.ok(
    isPlainObject(expectedConfig),
    'Expected production config missing for inactive candidate parity'
  );
  assert.ok(
    isPlainObject(expectedConfig.assets) &&
      typeof expectedConfig.assets.binding === 'string' &&
      expectedConfig.assets.binding.length > 0,
    'Expected config assets binding missing'
  );
  assert.ok(isPlainObject(expectedConfig.vars), 'Expected config vars missing');
  const seen = new Set([expectedConfig.assets.binding]);
  for (const [name, value] of Object.entries(expectedConfig.vars)) {
    assert.ok(
      typeof name === 'string' && name.length > 0 && typeof value === 'string',
      'Malformed expected config var'
    );
    assert.ok(!seen.has(name), 'Duplicate expected config binding');
    seen.add(name);
  }
  if (expectedConfig.services !== undefined) {
    assert.ok(
      Array.isArray(expectedConfig.services),
      'Malformed expected config services'
    );
    for (const service of expectedConfig.services) {
      assert.ok(
        isPlainObject(service) &&
          Object.keys(service).every(
            (key) =>
              key === 'binding' || key === 'service' || key === 'entrypoint'
          ) &&
          typeof service.binding === 'string' &&
          service.binding.length > 0 &&
          typeof service.service === 'string' &&
          service.service.length > 0 &&
          (service.entrypoint === undefined ||
            (typeof service.entrypoint === 'string' &&
              service.entrypoint.length > 0)),
        'Malformed expected config service binding'
      );
      assert.ok(
        !seen.has(service.binding),
        'Duplicate expected config binding'
      );
      seen.add(service.binding);
    }
  }
  assert.ok(
    isPlainObject(expectedConfig.secrets) &&
      Array.isArray(expectedConfig.secrets.required),
    'Expected config required secrets missing'
  );
  for (const name of expectedConfig.secrets.required) {
    assert.ok(
      typeof name === 'string' && name.length > 0,
      'Malformed expected required secret'
    );
    assert.ok(!seen.has(name), 'Duplicate expected config binding');
    seen.add(name);
  }
  assert.ok(
    typeof expectedConfig.compatibility_date === 'string' &&
      DATE_PATTERN.test(expectedConfig.compatibility_date),
    'Expected config compatibility_date invalid'
  );
  assert.ok(
    Array.isArray(expectedConfig.compatibility_flags) &&
      expectedConfig.compatibility_flags.every(
        (flag) => typeof flag === 'string' && flag.length > 0
      ),
    'Expected config compatibility_flags invalid'
  );
}

/**
 * Derives the exact Cloudflare version binding map admitted by the verified
 * production publication config plus all secret_text bindings present on the
 * active serving version.
 */
export function expectedBindingsFromConfig(expectedConfig, activeBindings) {
  assertExpectedConfigShape(expectedConfig);
  const expected = Object.create(null);
  const assetsBinding = expectedConfig.assets.binding;
  expected[assetsBinding] = { name: assetsBinding, type: 'assets' };
  for (const [name, value] of Object.entries(expectedConfig.vars)) {
    expected[name] = { name, type: 'plain_text', text: value };
  }
  for (const service of expectedConfig.services ?? []) {
    expected[service.binding] = {
      name: service.binding,
      type: 'service',
      service: service.service,
      ...(service.entrypoint !== undefined
        ? { entrypoint: service.entrypoint }
        : {}),
    };
  }
  const secretNames = new Set(expectedConfig.secrets.required);
  for (const [name, binding] of Object.entries(activeBindings)) {
    if (binding.type !== 'secret_text') continue;
    assert.ok(
      isDeepStrictEqual(binding, { name, type: 'secret_text' }),
      'Inactive candidate binding parity failed'
    );
    secretNames.add(name);
  }
  for (const name of secretNames) {
    assert.ok(
      !Object.hasOwn(expected, name),
      'Inactive candidate binding parity failed'
    );
    expected[name] = { name, type: 'secret_text' };
  }
  return expected;
}

function assertCandidateBindings(activeVersion, candidate, expectedConfig) {
  const candidateBindings = normalizedBindingMap(candidate.resources.bindings);
  const activeBindings = normalizedBindingMap(activeVersion.resources.bindings);
  if (isDeepStrictEqual(candidateBindings, activeBindings)) return;
  if (expectedConfig === undefined) {
    assert.deepEqual(
      candidateBindings,
      activeBindings,
      'Inactive candidate binding parity failed'
    );
    return;
  }
  const expectedBindings = expectedBindingsFromConfig(
    expectedConfig,
    activeBindings
  );
  assert.deepEqual(
    candidateBindings,
    expectedBindings,
    'Inactive candidate binding parity failed'
  );
}

function assertCandidateRuntime(activeVersion, candidate, expectedConfig) {
  assert.ok(
    isPlainObject(candidate.resources.script_runtime) &&
      isPlainObject(activeVersion.resources.script_runtime),
    'Version runtime metadata missing for inactive candidate parity'
  );
  const candidateRuntime = candidate.resources.script_runtime;
  const activeRuntime = activeVersion.resources.script_runtime;
  if (isDeepStrictEqual(candidateRuntime, activeRuntime)) return;
  if (expectedConfig === undefined) {
    assert.deepEqual(
      candidateRuntime,
      activeRuntime,
      'Inactive candidate runtime parity failed'
    );
    return;
  }
  const normalizeRuntimeFlags = (runtime) =>
    Array.isArray(runtime.compatibility_flags)
      ? {
          ...runtime,
          compatibility_flags: [...runtime.compatibility_flags].sort(),
        }
      : runtime;
  const expectedRuntime = {
    ...activeRuntime,
    compatibility_date: expectedConfig.compatibility_date,
    compatibility_flags: [...expectedConfig.compatibility_flags],
  };
  assert.deepEqual(
    normalizeRuntimeFlags(candidateRuntime),
    normalizeRuntimeFlags(expectedRuntime),
    'Inactive candidate runtime parity failed'
  );
}

const normalizeScript = (script) => {
  assert.ok(isPlainObject(script), 'Version script metadata missing');
  const { etag: _etag, last_deployed_from: _from, ...rest } = script;
  return rest;
};

function assertCandidateModules(activeVersion, candidate) {
  if (
    candidate.main_module !== undefined ||
    activeVersion.main_module !== undefined
  ) {
    assert.equal(
      candidate.main_module,
      activeVersion.main_module,
      'Inactive candidate main module differs'
    );
  }
  const candidateModules = candidate.resources?.modules ?? candidate.modules;
  if (candidateModules === undefined) return;
  assert.ok(
    Array.isArray(candidateModules),
    'Inactive candidate modules metadata differs'
  );
  const activeModules =
    activeVersion.resources?.modules ?? activeVersion.modules;
  const activeTypes = new Set(
    Array.isArray(activeModules)
      ? activeModules.map((entry) => entry?.content_type ?? null)
      : ['application/javascript+module']
  );
  for (const entry of candidateModules) {
    assert.ok(
      isPlainObject(entry) &&
        typeof entry.name === 'string' &&
        /\.(?:m?js)$/u.test(entry.name) &&
        activeTypes.has(entry.content_type ?? null),
      'Inactive candidate contains unexpected module entry'
    );
  }
}

/**
 * Verifies an inactive uploaded candidate against the active serving version:
 * exact provenance annotations/tag/trigger, strict ordering (newer than
 * active), and deep parity on bindings, script_runtime, and script metadata
 * (allowing exact parity with the current verified production config when
 * supplied).
 */
export function assertCandidateParity({
  activeVersion,
  candidate,
  expectedSha,
  expectedDigest,
  activeSha,
  expectedConfig,
}) {
  assert.ok(
    isPlainObject(activeVersion) && isPlainObject(candidate),
    'Version detail missing for inactive candidate parity'
  );
  if (expectedConfig !== undefined) assertExpectedConfigShape(expectedConfig);
  assert.match(activeVersion.id ?? '', UUID_PATTERN);
  assert.match(candidate.id ?? '', UUID_PATTERN);
  assert.notEqual(
    canonicalDeploymentId(candidate.id),
    canonicalDeploymentId(activeVersion.id),
    'Inactive candidate cannot equal the active version'
  );
  const annotations = candidate.annotations;
  assert.ok(
    isPlainObject(annotations) &&
      Object.keys(annotations).sort().join() ===
        [MESSAGE, TAG, TRIGGER].sort().join(),
    'Inactive candidate annotations differ'
  );
  assert.equal(
    annotations[TRIGGER],
    'version_upload',
    'Inactive candidate trigger differs'
  );
  assert.ok(
    typeof annotations[MESSAGE] === 'string' &&
      SHA_PATTERN.test(annotations[MESSAGE]),
    'Inactive candidate source SHA invalid'
  );
  assert.ok(
    typeof annotations[TAG] === 'string' &&
      DIGEST_PATTERN.test(annotations[TAG]),
    'Inactive candidate digest invalid'
  );
  if (expectedSha !== undefined)
    assert.equal(
      annotations[MESSAGE],
      expectedSha,
      'Inactive candidate source SHA differs'
    );
  if (expectedDigest !== undefined)
    assert.equal(
      annotations[TAG],
      expectedDigest,
      'Inactive candidate digest differs'
    );
  if (activeSha)
    assert.notEqual(
      annotations[MESSAGE],
      activeSha,
      'Inactive candidate matches active source SHA'
    );
  assert.ok(
    Number.isSafeInteger(candidate.number) &&
      Number.isSafeInteger(activeVersion.number) &&
      candidate.number > activeVersion.number,
    'Inactive candidate must be newer than active version'
  );
  assert.ok(
    isPlainObject(activeVersion.resources) &&
      isPlainObject(candidate.resources),
    'Version resources missing for inactive candidate parity'
  );
  assertCandidateBindings(activeVersion, candidate, expectedConfig);
  assertCandidateRuntime(activeVersion, candidate, expectedConfig);
  assert.deepEqual(
    normalizeScript(candidate.resources.script),
    normalizeScript(activeVersion.resources.script),
    'Inactive candidate script parity failed'
  );
  assertCandidateModules(activeVersion, candidate);
}

/**
 * Verifies that a restored publication receipt accounts for the inactive
 * candidate and proves restore parity against the live active deployment.
 */
export function assertRolledBackCandidateReceipt({
  receipt,
  run,
  job,
  app,
  worker,
  rollback,
  deployments,
}) {
  assert.ok(
    isPlainObject(receipt),
    'Missing rolled-back receipt for inactive candidate'
  );
  const neverStaged = receiptWasNeverStaged(receipt);
  assert.ok(
    neverStaged || VERIFIED_RESTORED_STATES.has(receipt.state),
    'Inactive candidate receipt is not a verified rolled-back publish'
  );
  assert.equal(receipt.app, app, 'Rolled-back receipt app differs');
  assert.equal(receipt.worker, worker, 'Rolled-back receipt worker differs');
  assert.ok(
    isPlainObject(run) && Number.isSafeInteger(run.id) && run.id > 0,
    'Missing run context for rolled-back receipt'
  );
  assert.ok(
    isPlainObject(job) &&
      Number.isSafeInteger(job.run_attempt) &&
      job.run_attempt > 0,
    'Missing job context for rolled-back receipt'
  );
  assert.equal(
    receipt.runId,
    String(run.id),
    'Rolled-back receipt run differs'
  );
  assert.equal(
    receipt.sha,
    run.head_sha,
    'Rolled-back receipt source SHA differs'
  );
  assert.equal(
    receipt.runAttempt,
    String(job.run_attempt),
    'Rolled-back receipt attempt differs'
  );
  assert.match(
    receipt.sha ?? '',
    SHA_PATTERN,
    'Rolled-back receipt source SHA invalid'
  );
  assert.match(
    receipt.digest ?? '',
    DIGEST_PATTERN,
    'Rolled-back receipt digest invalid'
  );
  const minimized = isMinimizedReceipt(receipt);
  const candidateKey = minimized
    ? receipt.versionFingerprint
    : receipt.versionId;
  const keyPattern = minimized ? fingerprintPattern : UUID_PATTERN;
  assert.match(
    candidateKey ?? '',
    keyPattern,
    'Rolled-back receipt version identity invalid'
  );
  const canonicalKey = minimized
    ? candidateKey
    : canonicalDeploymentId(candidateKey);
  assert.ok(
    receiptMatchesSplit(receipt, rollback.versions),
    'Active deployment drifted from rolled-back candidate baseline'
  );
  // A never-staged candidate had no module parity to prove; it qualifies
  // only while no deployment, active or historical, has ever named it.
  if (neverStaged)
    assertNeverStagedEvidence({
      deployments,
      isCandidate: (id) => receiptVersionKey(receipt, id) === canonicalKey,
      matchesRollback: (split) => receiptMatchesSplit(receipt, split),
    });
  else
    assert.ok(
      receiptHasModuleParity(receipt),
      'Inactive candidate failed module parity'
    );
  const allowedKeys = new Set([canonicalKey]);
  const priorCandidates = minimized
    ? receipt.inactiveCandidateFingerprints
    : receipt.inactiveCandidateIds;
  if (priorCandidates !== undefined) {
    assert.ok(
      Array.isArray(priorCandidates) && priorCandidates.length < 100,
      'Malformed inactive candidate list in receipt'
    );
    for (const key of priorCandidates) {
      assert.match(
        key ?? '',
        keyPattern,
        'Malformed inactive candidate id in receipt'
      );
      allowedKeys.add(minimized ? key : canonicalDeploymentId(key));
    }
  }
  return { allowedKeys, canonicalKey };
}

/**
 * Classifies hosted versions matching (sha, digest) against deployments[0].
 * An exact 100% active match reconciles without another upload; any partial
 * or ambiguous active match fails closed; inactive matches defer to
 * assertInactiveCandidatesSafe after history verification.
 */
export function classifyMatchingVersions({ deployments, matches }) {
  const canonicalMatches = matches.map(canonicalDeploymentId);
  const activeSplit = (deployments[0]?.versions ?? []).map((version) => ({
    ...version,
    version_id: canonicalDeploymentId(version.version_id),
  }));
  const hasActiveMatch = activeSplit.some((entry) =>
    canonicalMatches.includes(entry.version_id)
  );
  if (hasActiveMatch) {
    assert.ok(
      canonicalMatches.length <= 1,
      'Ambiguous matching production versions'
    );
    assert.deepEqual(
      activeSplit,
      [{ version_id: canonicalMatches[0], percentage: 100 }],
      'Matching production version must be active at 100% before upload'
    );
    const candidates = deployments.filter(
      (deployment) =>
        Array.isArray(deployment.versions) &&
        !deployment.versions.some(
          (version) =>
            canonicalDeploymentId(version.version_id) === canonicalMatches[0]
        )
    );
    return { activeMatch: true, candidates };
  }
  return { activeMatch: false, candidates: deployments };
}

/**
 * Evaluates hosted versions against the active deployment and any verified
 * rolled-back receipt. Refuses unreceipted inactive matches, foreign versions
 * newer than the active deployment, active deployment splits or drift, and
 * any candidate whose provenance or resource parity fails.
 */
export function assertInactiveCandidatesSafe({
  deployments,
  observedVersions,
  matches,
  sha,
  digest,
  repository,
  app,
  worker,
  rollback,
  restoredContext,
  reconciledRecord,
  activeSha,
  expectedConfig,
}) {
  const canonicalMatches = matches.map(canonicalDeploymentId);
  const activeVersions = (deployments[0]?.versions ?? []).map((entry) => ({
    ...entry,
    version_id: canonicalDeploymentId(entry.version_id),
  }));
  assert.ok(
    activeVersions.length === 1 && activeVersions[0].percentage === 100,
    'Active production deployment must serve one version at 100%'
  );
  const servingId = activeVersions[0].version_id;
  const activeVersion = observedVersions.find(
    (version) => canonicalDeploymentId(version.id) === servingId
  );
  assert.ok(activeVersion, 'Active version detail missing from inventory');

  const inactiveMatches = canonicalMatches.filter((id) => id !== servingId);
  const nonServing = observedVersions.filter(
    (version) => canonicalDeploymentId(version.id) !== servingId
  );
  let newerInactive = [];
  if (nonServing.length > 0) {
    assert.ok(
      Number.isSafeInteger(activeVersion.number),
      'Active version number missing from inventory'
    );
    newerInactive = nonServing.filter((version) => {
      assert.ok(
        Number.isSafeInteger(version.number),
        'Hosted version number missing from inventory'
      );
      return version.number >= activeVersion.number;
    });
  }

  // A reviewed version that never served stays inactive by design. Only its
  // exact pinned version is exempt, and never as a match for this source.
  const pinnedOrphans = resolvedInactiveVersionIds({
    repository,
    app,
    worker,
    versions: newerInactive,
    deployments,
    reconciledRecord,
  });
  const candidateIds = new Set([
    ...inactiveMatches,
    ...newerInactive
      .map((version) => canonicalDeploymentId(version.id))
      .filter((id) => !pinnedOrphans.has(id)),
  ]);
  if (candidateIds.size === 0) return [];

  if (!restoredContext) {
    if (inactiveMatches.length > 0)
      assert.fail(
        'Matching production version must be active at 100% before upload'
      );
    assert.fail(
      'Unexpected inactive version newer than active deployment; owner reconciliation required'
    );
  }

  const { receipt, run, job } = restoredContext;
  const { allowedKeys, canonicalKey } = assertRolledBackCandidateReceipt({
    receipt,
    run,
    job,
    app,
    worker,
    rollback,
    deployments,
  });

  const verifiedIds = [];
  for (const id of [...candidateIds].sort()) {
    const key = receiptVersionKey(receipt, id);
    assert.ok(
      allowedKeys.has(key),
      'Unrecognized inactive candidate version; owner reconciliation required'
    );
    const candidate = observedVersions.find(
      (version) => canonicalDeploymentId(version.id) === id
    );
    assert.ok(candidate, 'Inactive candidate detail missing from inventory');
    const isCurrentMatch = inactiveMatches.includes(id);
    const isReceiptHead = key === canonicalKey;
    if (isCurrentMatch && isReceiptHead) {
      assert.equal(
        receipt.sha,
        sha,
        'Rolled-back receipt source SHA differs from matching candidate'
      );
      assert.equal(
        receipt.digest,
        digest,
        'Rolled-back receipt digest differs from matching candidate'
      );
    }
    assertCandidateParity({
      activeVersion,
      candidate,
      expectedSha: isCurrentMatch
        ? sha
        : isReceiptHead
          ? receipt.sha
          : undefined,
      expectedDigest: isCurrentMatch
        ? digest
        : isReceiptHead
          ? receipt.digest
          : undefined,
      activeSha,
      expectedConfig,
    });
    verifiedIds.push(id);
  }
  return verifiedIds;
}
