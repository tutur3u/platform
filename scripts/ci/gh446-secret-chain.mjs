// The release behind a serving version that only GH-446 secret writes changed.
//
// A secret write creates a version that copies its parent's code, runtime and
// bindings and records `workers/triggered_by: secret` with no release message.
// A publisher that recognises only its own uploads would refuse such a
// version. This walk (Desk e E225i, E229) admits it when every version from
// the serving one back to a recognised release is such a write and nothing
// changed except GH-446 secret_text names and the names in
// ADDED_SECRET_NAMES, which a step may only add. Its own walk, not
// shared-secret-floor.mjs releaseBehind: that one returns only the commit,
// admits `upload` releases and caps at 8; this needs every step's versions.
//
// Limitation: the API lists secret bindings (secret_text, and secret_key key
// material) by name and type only. A rotated value leaves no trace, so a
// value change of ANY secret, listed or not, passes a step whose names and
// types are unchanged. Only added or removed names are bound to the list.
//
// Every link, serving head down to the release, must hold equal etag,
// runtime and module digests (Desk e E233a ruling 2), not only the two ends.
//
// Interface (stable; other publishers consume it): walkSecretChain({ head,
// listing, readVersion, isRelease, moduleDigests }) -> { release, steps }.
// The caller keeps `head` as its baseline and restore target.
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';

/** The GH-446 secret_text bindings a step may add or remove; never widen. */
export const GH446_SECRET_NAMES = Object.freeze([
  'APP_COORDINATION_TOKEN_SIGNER',
  'APP_COORDINATION_TOKEN_NEXT_SECRET',
  'TUTURUUU_APP_COORDINATION_SECRET',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_KEY',
]);
/**
 * Other secret_text bindings a step may add, never remove. Each is set on the
 * live Worker before the release that requires it:
 * - TURNSTILE_SECRET_KEY checks the answer to the browser check.
 */
export const ADDED_SECRET_NAMES = Object.freeze(['TURNSTILE_SECRET_KEY']);
/** Secret writes walked at most; a longer chain refuses. */
export const SECRET_CHAIN_CAP = 4;
/** Listed versions read: the chain, its release and two newer uploads. */
export const SECRET_CHAIN_LISTING = SECRET_CHAIN_CAP + 3;

const TRIGGER = 'workers/triggered_by';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const VERSION = ['annotations', 'id', 'metadata', 'number', 'resources'];
const RESOURCES = ['bindings', 'script', 'script_runtime'];
// last_deployed_from describes how the version was made, not what it runs.
const SCRIPT_IGNORED = ['last_deployed_from'];

// Fixed refusal text: names and counts only, never values or bodies. Only
// assert.ok carries it, because the other assertions append compared values.
export const SECRET_CHAIN_FAILURES = Object.freeze({
  read: 'Secret-write baseline read failed',
  listing: 'Secret-write baseline listing is unreadable',
  contiguous: 'Secret-write baseline chain is not contiguous',
  trigger: 'Secret-write baseline step is not a secret write',
  cap: 'Secret-write baseline chain exceeds its cap',
  release: 'Secret-write baseline names no recognised release',
  shape: 'Secret-write baseline version shape is unknown',
  runtime: 'Secret-write baseline runtime differs',
  script: 'Secret-write baseline script differs',
  bindings: 'Secret-write baseline changed a non-secret binding',
  secretName: 'Secret-write baseline changed an unlisted secret name',
  secretType: 'Secret-write baseline secret is not secret_text',
  modules: 'Secret-write baseline module bytes differ',
});
const FAIL = SECRET_CHAIN_FAILURES;
export const SECRET_CHAIN_CHECKS = Object.freeze(
  Object.entries(FAIL).map(([key, text]) => [
    text,
    `secret-baseline-${key.replace(/[A-Z]/gu, (c) => `-${c.toLowerCase()}`)}`,
  ])
);

const plain = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const known = (value, fields) =>
  plain(value) && Object.keys(value).every((key) => fields.includes(key));

/** A version a secret write made: its only annotation names that trigger. */
export function isSecretWrite(version) {
  return (
    plain(version?.annotations) &&
    isDeepStrictEqual(version.annotations, { [TRIGGER]: 'secret' })
  );
}

async function read(action) {
  try {
    return await action();
  } catch {
    throw new Error(FAIL.read);
  }
}

/** The listing's items, newest first, each number once and descending. */
function listed(body) {
  const items = body?.items;
  assert.ok(
    Array.isArray(items) &&
      items.length > 0 &&
      items.length <= SECRET_CHAIN_LISTING &&
      items.every(
        (item, index) =>
          plain(item) &&
          UUID.test(item.id ?? '') &&
          Number.isSafeInteger(item.number) &&
          (index === 0 || item.number < items[index - 1].number)
      ),
    FAIL.listing
  );
  return items;
}

function bindingsOf(version) {
  const list = version.resources.bindings;
  assert.ok(Array.isArray(list), FAIL.bindings);
  const map = new Map();
  for (const binding of list) {
    assert.ok(
      plain(binding) &&
        typeof binding.name === 'string' &&
        !map.has(binding.name),
      FAIL.bindings
    );
    map.set(binding.name, binding);
  }
  return map;
}

const isSecretText = (binding) =>
  isDeepStrictEqual(Object.keys(binding).sort(), ['name', 'type']) &&
  binding.type === 'secret_text';

/**
 * One step, `child` written from `parent` by a secret write: same runtime,
 * same script (etag included), and the same bindings except GH-446 secret
 * names added or removed and ADDED_SECRET_NAMES added, each of them bare
 * secret_text.
 */
export function assertSecretStep(
  child,
  parent,
  switchNames = [],
  addedNames = []
) {
  assert.ok(isSecretWrite(child), FAIL.trigger);
  assert.ok(
    known(child, VERSION) &&
      known(parent, VERSION) &&
      known(child.resources, RESOURCES) &&
      known(parent.resources, RESOURCES),
    FAIL.shape
  );
  assert.ok(
    plain(child.resources.script_runtime) &&
      isDeepStrictEqual(
        child.resources.script_runtime,
        parent.resources.script_runtime
      ),
    FAIL.runtime
  );
  const script = (value) =>
    plain(value)
      ? Object.fromEntries(
          Object.entries(value).filter(([key]) => !SCRIPT_IGNORED.includes(key))
        )
      : undefined;
  const etag = child.resources.script?.etag;
  assert.ok(
    typeof etag === 'string' &&
      etag !== '' &&
      script(child.resources.script) !== undefined &&
      isDeepStrictEqual(
        script(child.resources.script),
        script(parent.resources.script)
      ),
    FAIL.script
  );
  const now = bindingsOf(child);
  const before = bindingsOf(parent);
  for (const name of new Set([...now.keys(), ...before.keys()])) {
    const sides = [now.get(name), before.get(name)].filter(Boolean);
    // switchNames: the caller's reviewed on/off switches, under the same rule.
    if (GH446_SECRET_NAMES.includes(name) || switchNames.includes(name)) {
      assert.ok(sides.every(isSecretText), FAIL.secretType);
      continue;
    }
    if (sides.length === 2 && isDeepStrictEqual(sides[0], sides[1])) continue;
    // addedNames: names only the caller's Worker may gain, under the same rule.
    if (
      (ADDED_SECRET_NAMES.includes(name) || addedNames.includes(name)) &&
      !before.has(name)
    ) {
      assert.ok(isSecretText(now.get(name)), FAIL.secretType);
      continue;
    }
    assert.ok(
      !sides.some(({ type }) => type === 'secret_text'),
      FAIL.secretName
    );
    assert.fail(FAIL.bindings);
  }
}

/**
 * Walks from `head` (the serving version) back through contiguous secret
 * writes to the version `isRelease` recognises, and proves every link holds
 * the same module digests (each version read once, at most CAP + 1). `listing` is the newest-first versions page;
 * `readVersion(id)` and `moduleDigests(id)` are the publisher's reads.
 * `switchNames` admits one app's reviewed switches on its steps, `addedNames`
 * the reviewed names that one Worker may gain and never lose.
 * Returns the release version and the walked step count; the caller keeps
 * `head` as its restore target.
 */
export async function walkSecretChain({
  head,
  listing,
  readVersion,
  isRelease,
  moduleDigests,
  switchNames = [],
  addedNames = [],
}) {
  assert.ok(isSecretWrite(head), FAIL.trigger);
  assert.ok(
    UUID.test(head.id ?? '') && Number.isSafeInteger(head.number),
    FAIL.contiguous
  );
  const items = listed(listing);
  let index = items.findIndex(({ id }) => id === head.id);
  assert.ok(index >= 0 && items[index].number === head.number, FAIL.contiguous);
  const digests = new Map();
  const modulesOf = (id) => {
    if (!digests.has(id))
      digests.set(
        id,
        read(() => moduleDigests(id))
      );
    return digests.get(id);
  };
  let child = head;
  for (let steps = 1; ; steps += 1) {
    assert.ok(steps <= SECRET_CHAIN_CAP, FAIL.cap);
    index += 1;
    const entry = items[index];
    assert.ok(
      entry !== undefined && entry.number === child.number - 1,
      FAIL.contiguous
    );
    const parent = await read(() => readVersion(entry.id));
    assert.ok(
      parent?.id === entry.id && parent.number === entry.number,
      FAIL.contiguous
    );
    assertSecretStep(child, parent, switchNames, addedNames);
    const [mine, theirs] = await Promise.all([
      modulesOf(child.id),
      modulesOf(parent.id),
    ]);
    assert.ok(
      plain(mine) &&
        Object.keys(mine).length > 0 &&
        isDeepStrictEqual(mine, theirs),
      FAIL.modules
    );
    if (!isSecretWrite(parent)) {
      let recognised = false;
      try {
        recognised = isRelease(parent) === true;
      } catch {
        recognised = false;
      }
      assert.ok(recognised, FAIL.release);
      return { release: parent, steps };
    }
    child = parent;
  }
}
