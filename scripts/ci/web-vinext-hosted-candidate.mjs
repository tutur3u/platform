import assert from 'node:assert/strict';
import { activeMountNames } from './web-mount-publication.mjs';
import { WEB_ACTIVE_MOUNTS_BINDING } from './web-mount-serving.mjs';
import { boundParentStaging } from './web-parent-staging-lists.mjs';
import { applyWebSso, versionWebSso } from './web-sso-bindings.mjs';
import {
  boundCreditsId,
  updateCreditsBinding,
} from './web-vinext-credits-binding.mjs';

function updateMountBinding(bindings, value) {
  if (value === undefined) return;
  activeMountNames(value);
  bindings[WEB_ACTIVE_MOUNTS_BINDING] = {
    name: WEB_ACTIVE_MOUNTS_BINDING,
    type: 'plain_text',
    text: value,
  };
}

export const STAMP = 'PLATFORM_DEPLOYMENT_STAMP';
export const TAG = 'workers/tag';
export const MESSAGE = 'workers/message';
export const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const SHA = /^[0-9a-f]{40}$/u;
export const TRIGGER = 'workers/triggered_by';
export const SECRET_SOURCE =
  'Cannot verify secret inheritance from the inactive latest version';

export const message = ({ family, seal }) => `vinext ${family} ${seal.sha}`;
export const header = (sha) => `/*\n  x-tuturuuu-build: ${sha}\n`;

/** The build SHA a pipeline-uploaded version records in all three places. */
export function previousSha(target, version) {
  const recorded = version.annotations?.[MESSAGE];
  const prefix = `vinext ${target.family} `;
  const sha = version.resources.script_runtime.assets.raw_headers?.match(
    /^\/\*\n  x-tuturuuu-build: ([a-f0-9]{40})\n$/u
  )?.[1];
  assert.ok(
    SHA.test(sha ?? '') &&
      (recorded === prefix + sha || recorded === prefix + sha.slice(0, 12)),
    'Unrecognized baseline build identity'
  );
  assert.equal(
    bindingMap(version.resources.bindings)[STAMP]?.text,
    sha.slice(0, 12)
  );
  return sha;
}

export function bindingMap(list) {
  const map = Object.fromEntries(
    list.map((binding) => [binding.name, binding])
  );
  assert.equal(Object.keys(map).length, list.length, 'Duplicate bindings');
  return map;
}

const normalizeScript = ({ etag, last_deployed_from, ...rest }) => rest;

export function normalizeCompatibilityFlags(settings) {
  const normalized = { ...settings };
  if (Array.isArray(normalized.bindings)) {
    normalized.bindings = Object.values(bindingMap(normalized.bindings)).sort(
      (a, b) => a.name.localeCompare(b.name)
    );
  }
  if (!Object.hasOwn(settings, 'compatibility_flags')) return normalized;
  const flags = settings.compatibility_flags;
  assert.ok(
    Array.isArray(flags) && flags.every((flag) => typeof flag === 'string'),
    'Invalid compatibility flags'
  );
  return { ...normalized, compatibility_flags: [...new Set(flags)].sort() };
}

export function assertCandidate(target, before, candidate) {
  const old = before.version.resources;
  const next = candidate.resources;
  const bindings = bindingMap(structuredClone(old.bindings));
  bindings[STAMP].text = target.seal.sha.slice(0, 12);
  updateMountBinding(bindings, target.activeMounts);
  updateCreditsBinding(bindings, target.family, target.creditsHyperdriveId);
  applyWebSso(bindings, before.sso, next.bindings);
  Object.assign(bindings, before.parentStaging);
  assert.deepEqual(
    bindingMap(next.bindings),
    bindings,
    'Version binding parity failed'
  );
  const runtime = structuredClone(old.script_runtime);
  assert.equal(
    runtime.assets.headers.rules['/*'].set['x-tuturuuu-build'],
    before.sha
  );
  runtime.assets.raw_headers = header(target.seal.sha);
  runtime.assets.headers.rules['/*'].set['x-tuturuuu-build'] = target.seal.sha;
  assert.deepEqual(
    normalizeCompatibilityFlags(next.script_runtime),
    normalizeCompatibilityFlags(runtime),
    'Version runtime parity failed'
  );
  assert.deepEqual(
    normalizeScript(next.script),
    normalizeScript(old.script),
    'Version script parity failed'
  );
  assert.deepEqual(
    candidate.annotations,
    {
      [MESSAGE]: message(target),
      [TAG]: target.digest,
      [TRIGGER]: 'version_upload',
    },
    'Version annotations differ'
  );
}

export function expectedSettings(target, before, candidate) {
  const expected = structuredClone(before.settings);
  if (candidate) {
    const bindings = bindingMap(expected.bindings);
    assert.deepEqual(
      bindings[STAMP],
      bindingMap((before.projected ?? before.version).resources.bindings)[STAMP]
    );
    bindings[STAMP].text = target.seal.sha.slice(0, 12);
    updateMountBinding(bindings, target.activeMounts);
    updateCreditsBinding(bindings, target.family, target.creditsHyperdriveId);
    applyWebSso(bindings, before.sso, candidate.resources.bindings);
    Object.assign(bindings, before.parentStaging);
    expected.bindings = Object.values(bindings);
    expected.annotations = candidate.annotations;
  }
  return expected;
}

// Public settings keys; the non-versioned ones are pinned to script-settings.
const SETTINGS_KEYS = [
  'annotations',
  'bindings',
  'compatibility_date',
  'compatibility_flags',
  'logpush',
  'observability',
  'placement',
  'tags',
  'tail_consumers',
  'usage_model',
];

/**
 * Public settings project the latest upload. A failed run that rolled back
 * can leave an inactive candidate as that upload. Verify that its metadata
 * matches a newer Vinext candidate of this family built on the serving version.
 * Every element of an inactive chain must match the serving version and its own
 * seal, but only the top element is the latest upload the public settings
 * show: pass `latest: false` for the others.
 */
export function assertSettingsProjection({
  family,
  current,
  currentSha,
  projected,
  settings,
  scriptSettings,
  latest = true,
}) {
  let projectedSha = currentSha;
  if (projected.id !== current.id) {
    const annotations = projected.annotations;
    const leftover =
      typeof annotations?.[MESSAGE] === 'string' &&
      annotations[MESSAGE].match(
        new RegExp(`^vinext ${family} ([0-9a-f]{40})$`, 'u')
      );
    assert.ok(
      annotations !== null &&
        typeof annotations === 'object' &&
        !Array.isArray(annotations) &&
        Object.keys(annotations).sort().join() ===
          [MESSAGE, TAG, TRIGGER].sort().join() &&
        annotations[TRIGGER] === 'version_upload' &&
        typeof annotations[TAG] === 'string' &&
        /^[0-9a-f]{64}$/u.test(annotations[TAG]) &&
        leftover &&
        leftover[1] !== currentSha &&
        Number.isSafeInteger(projected.number) &&
        Number.isSafeInteger(current.number) &&
        projected.number > current.number,
      'Latest upload is not an inactive Vinext candidate'
    );
    projectedSha = leftover[1];
    assertCandidate(
      {
        family,
        digest: annotations[TAG],
        seal: { sha: projectedSha },
        creditsHyperdriveId: boundCreditsId(
          family,
          bindingMap(projected.resources.bindings)
        ),
        activeMounts: bindingMap(projected.resources.bindings)[
          WEB_ACTIVE_MOUNTS_BINDING
        ]?.text,
      },
      {
        version: current,
        sha: currentSha,
        sso: versionWebSso(family, projected.resources.bindings),
        parentStaging: boundParentStaging(family, projected.resources.bindings),
      },
      projected
    );
    if (latest) {
      assert.deepEqual(
        Object.keys(settings ?? {}).sort(),
        SETTINGS_KEYS,
        'Unexpected public settings'
      );
      const runtime = normalizeCompatibilityFlags(
        current.resources.script_runtime
      );
      assert.deepEqual(
        {
          bindings: bindingMap(settings.bindings),
          compatibility_date: settings.compatibility_date,
          compatibility_flags:
            normalizeCompatibilityFlags(settings).compatibility_flags,
          usage_model: settings.usage_model,
          logpush: settings.logpush,
          observability: settings.observability,
          tags: settings.tags,
          tail_consumers: settings.tail_consumers,
        },
        {
          bindings: bindingMap(projected.resources.bindings),
          compatibility_date: runtime.compatibility_date,
          compatibility_flags: runtime.compatibility_flags,
          usage_model: runtime.usage_model,
          logpush: scriptSettings.logpush,
          observability: scriptSettings.observability,
          tags: scriptSettings.tags ?? [],
          tail_consumers: scriptSettings.tail_consumers ?? [],
        },
        'Latest upload settings drift from the serving version'
      );
    }
  }
  if (latest)
    assert.deepEqual(
      settings?.annotations,
      projected.annotations,
      'Latest version and settings differ'
    );
  return projectedSha;
}

/** The one version a deployment serves; a split rollout is refused. */
export function serving(deployment) {
  assert.match(deployment.id, UUID);
  assert.ok(
    deployment.versions.length === 1 &&
      deployment.versions[0].percentage === 100,
    'Active rollout is split'
  );
  assert.match(deployment.versions[0].version_id, UUID);
  return deployment.versions[0].version_id;
}

export const deploymentShares = (deployment) =>
  Object.fromEntries(
    deployment.versions.map(({ version_id, percentage }) => [
      version_id,
      percentage,
    ])
  );

export function assertRollbackSecretSource({
  family,
  current,
  projected,
  projectedSha,
  history,
  recent,
}) {
  const [rollback, priorWrite, earlierStage] = history;
  const rollbackMessage = rollback.annotations?.[MESSAGE];
  const run =
    typeof rollbackMessage === 'string' &&
    rollbackMessage.match(
      new RegExp(
        `^hosted vinext rollback ([1-9]\\d{0,19}) ${family} ${projectedSha}$`,
        'u'
      )
    )?.[1];
  assert.ok(run && priorWrite, SECRET_SOURCE);
  const mark = (phase) =>
    `hosted vinext ${phase} ${run} ${family} ${projectedSha}`;
  const promoted = priorWrite.annotations?.[MESSAGE] === mark('promote');
  const stage = promoted ? earlierStage : priorWrite;
  assert.ok(stage?.annotations?.[MESSAGE] === mark('stage'), SECRET_SOURCE);
  const writes = promoted ? [rollback, priorWrite, stage] : [rollback, stage];
  assert.ok(
    writes.every(({ id }) => UUID.test(id)) &&
      new Set(writes.map(({ id }) => id)).size === writes.length,
    SECRET_SOURCE
  );
  if (promoted)
    assert.deepEqual(
      priorWrite.versions,
      [{ version_id: projected.id, percentage: 100 }],
      SECRET_SOURCE
    );
  assert.equal(stage.versions?.length, 2, SECRET_SOURCE);
  assert.deepEqual(
    deploymentShares(stage),
    { [current.id]: 100, [projected.id]: 0 },
    SECRET_SOURCE
  );
  assert.equal(projected.number, current.number + 1, SECRET_SOURCE);
  assert.deepEqual(
    recent?.items?.map(({ id }) => id),
    [projected.id, current.id],
    SECRET_SOURCE
  );
}

/** The candidate must directly follow the latest upload seen at snapshot. */
export function assertUploadedNext(recent, candidateId, previousId) {
  assert.deepEqual(
    recent?.items?.map(({ id }) => id),
    [candidateId, previousId],
    'Another version was uploaded'
  );
}

export function matchesDigest(target, version) {
  return (
    version.annotations?.[TAG] === target.digest &&
    version.annotations?.[MESSAGE] === message(target)
  );
}
