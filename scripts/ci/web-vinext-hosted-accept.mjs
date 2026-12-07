import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { message, MESSAGE, TAG, UUID } from './web-vinext-hosted-candidate.mjs';
import {
  assertSecretSource,
  sameUploader,
} from './web-vinext-hosted-leftover.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';

export const LEFTOVER_ACCEPT_REFUSED = 'Named leftover acceptance refused';
export const LEFTOVER_CHECKS = Object.freeze([
  'named',
  'latest',
  'directSuccessor',
  'undeployed',
  'sameUploader',
  'sealTag',
  'buildMessage',
  'moduleBytes',
]);
const ENTRY = 'index.mjs';
const SHA = /^[0-9a-f]{40}$/u;
const RUN_ID = /^[1-9]\d{0,19}$/u;

/**
 * Parses `accept_leftovers`: comma-separated `<family>=<version uuid>` pairs,
 * each naming one selected family once. Empty input names nothing.
 */
export function parseAcceptLeftovers(input, families) {
  const text = String(input ?? '').trim();
  const accepted = {};
  if (text === '') return accepted;
  for (const entry of text.split(',')) {
    const match = /^([a-z][a-z-]*)=([0-9a-f-]{36})$/u.exec(entry.trim());
    assert.ok(match && UUID.test(match[2]), 'Invalid accept_leftovers entry');
    const [, family, id] = match;
    assert.ok(
      families.includes(family),
      'accept_leftovers names a family outside the allowlist'
    );
    assert.ok(
      !Object.hasOwn(accepted, family),
      'Duplicate family in accept_leftovers'
    );
    accepted[family] = id;
  }
  return accepted;
}

export const formatAcceptLeftovers = (accepted) =>
  Object.entries(accepted)
    .map(([family, id]) => `${family}=${id}`)
    .join(',');

/**
 * Named acceptance exists only for a manual production republish of an exact
 * `sha` and `seal_run_id`. Other triggers never read the input.
 */
export function acceptLeftoversInput(env, families) {
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch') return {};
  const accepted = parseAcceptLeftovers(env.VINEXT_ACCEPT_LEFTOVERS, families);
  if (Object.keys(accepted).length > 0) {
    assert.ok(
      env.VINEXT_INDEPENDENT_RELEASE !== 'true' &&
        !env.VINEXT_ROLLBACK_RUN_ID &&
        SHA.test(env.VINEXT_PRODUCTION_SHA ?? '') &&
        RUN_ID.test(env.VINEXT_SEAL_RUN_ID ?? ''),
      'accept_leftovers requires the sha and seal_run_id production republish inputs'
    );
  }
  return accepted;
}

/** Maps a Workers API `?include=modules` version to module sha256 digests. */
export function versionModuleDigests(result, id) {
  assert.ok(
    result?.id === id &&
      result.main_module === ENTRY &&
      Array.isArray(result.modules),
    'Version module inventory unavailable'
  );
  const found = new Map();
  for (const module of result.modules) {
    const name = module?.name;
    const content = module?.content_base64;
    assert.ok(
      typeof name === 'string' &&
        name !== '' &&
        !found.has(name) &&
        typeof content === 'string',
      'Version module inventory unavailable'
    );
    const bytes = Buffer.from(content, 'base64');
    assert.equal(bytes.toString('base64'), content, 'Invalid module encoding');
    found.set(name, sha256(bytes));
  }
  return Object.fromEntries(found);
}

export async function readVersionModules({ fetcher, url, headers }) {
  const response = await fetcher(url, {
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  assert.ok(response.ok, 'Version module readback failed');
  const data = await response.json();
  assert.equal(data?.success, true, 'Version module readback failed');
  return data.result;
}

/**
 * Every fixed check a named leftover must pass. `liveModules` is the digest
 * map read from the provider for the named version; when it is absent the
 * byte check fails.
 */
export function namedLeftoverChecks({
  id,
  target,
  current,
  projected,
  history,
  recent,
  expectedModules,
  liveModules,
}) {
  const listed = recent?.items?.map((item) => item?.id);
  return {
    named: UUID.test(id ?? '') && projected?.id === id && current?.id !== id,
    latest: isDeepStrictEqual(listed, [id, current?.id]),
    directSuccessor:
      Number.isSafeInteger(current?.number) &&
      projected?.number === current.number + 1,
    undeployed:
      Array.isArray(history) &&
      history.length > 0 &&
      history.every(
        (deployment) =>
          Array.isArray(deployment?.versions) &&
          deployment.versions.every((entry) => entry?.version_id !== id)
      ),
    sameUploader: Boolean(
      projected && current && sameUploader(projected, current)
    ),
    sealTag:
      typeof target?.digest === 'string' &&
      projected?.annotations?.[TAG] === target.digest,
    buildMessage:
      typeof target?.seal?.sha === 'string' &&
      projected?.annotations?.[MESSAGE] === message(target),
    moduleBytes:
      Object.keys(expectedModules ?? {}).length > 0 &&
      liveModules !== undefined &&
      isDeepStrictEqual(liveModules, expectedModules),
  };
}

export const acceptsNamedLeftover = (checks) =>
  LEFTOVER_CHECKS.every((name) => checks?.[name] === true);

/**
 * Establishes where the latest version's secrets come from before an upload
 * inherits them. An unnamed family needs a recorded rollback or a failed run's
 * receipt. A family named in `accept_leftovers` instead needs its named
 * version to be the undeployed direct successor of the serving version, from
 * the same uploader, tagged for this seal and serving the sealed module bytes.
 * Returns the acceptance evidence for a named family.
 */
export async function assertLatestSource({
  named,
  target,
  current,
  projected,
  projectedSha,
  history,
  recent,
  expectedModules,
  readModules,
  failedReceipts,
}) {
  const { family } = target;
  if (named === undefined) {
    if (
      projected.id !== current.id &&
      current.resources.bindings.some(
        ({ type }) => type === 'secret_text' || type === 'secret_key'
      )
    ) {
      await assertSecretSource(
        {
          family,
          current,
          projected,
          projectedSha,
          history,
          recent: await recent(),
        },
        failedReceipts
      );
    }
    return undefined;
  }
  const proof = { id: named, target, current, projected, history };
  proof.expectedModules = expectedModules;
  try {
    proof.recent = await recent();
    const structural = namedLeftoverChecks(proof);
    if (
      LEFTOVER_CHECKS.every(
        (name) => name === 'moduleBytes' || structural[name]
      )
    ) {
      proof.liveModules = versionModuleDigests(await readModules(named), named);
    }
  } catch {
    // An unreadable listing or module set leaves its check unproven.
  }
  const checks = namedLeftoverChecks(proof);
  const evidence = {
    version: named,
    accepted: acceptsNamedLeftover(checks),
    checks,
  };
  if (!evidence.accepted) {
    throw Object.assign(new Error(LEFTOVER_ACCEPT_REFUSED), {
      leftoverAcceptance: evidence,
    });
  }
  return evidence;
}
