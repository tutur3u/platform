// The release a slot verifier serves, read live for the signer floor.
//
// A secret write creates a version that copies the newest upload's code and
// carries no release message. The release behind the serving version is
// therefore found by walking back through contiguous `secret` versions, each
// proven to hold its parent's code, to the nearest version whose message
// names a full commit.
import assert from 'node:assert/strict';
import {
  COMMIT,
  SETTLED_MS,
  send,
  VERSION_ID,
  worker,
} from './shared-secret-api.mjs';

// The slot mint and the signer switch add one secret version each; a longer
// chain is unexpected and refuses rather than reading further back.
export const MAX_SECRET_CHAIN = 8;

const TRIGGER = 'workers/triggered_by';
const MESSAGE = 'workers/message';
// How a version that carries its own code and release message is created.
const RELEASE_TRIGGERS = new Set([
  'upload',
  'version_upload',
  'create_version_api',
]);

/** A Cloudflare read whose envelope reports success. */
async function read(fetchImpl, label, url, token) {
  const body = await send(fetchImpl, label, url, { token });
  assert.ok(body.success === true, `${label} did not succeed`);
  return body;
}

/**
 * The settled deployment serving `name` with exactly one version at 100% and
 * no staged entry, where that version is also the newest: a secret write
 * deploys a copy of the newest version, not of the serving one.
 */
export async function onlyVersion({
  token,
  name,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const { result } = await read(
    fetchImpl,
    `deployments of ${name}`,
    `${worker(name)}/deployments`,
    token
  );
  const deployment = result?.deployments?.[0];
  const versions = deployment?.versions;
  assert.ok(
    Array.isArray(versions) &&
      versions.length === 1 &&
      versions[0]?.percentage === 100 &&
      VERSION_ID.test(versions[0].version_id ?? '') &&
      VERSION_ID.test(deployment.id ?? ''),
    `${name} does not serve exactly one version at 100%`
  );
  const created = Date.parse(deployment.created_on ?? '');
  assert.ok(
    Number.isFinite(created) && now() - created >= SETTLED_MS,
    `${name} deployment is not yet ${SETTLED_MS / 60_000} minutes old`
  );
  const listed = await read(
    fetchImpl,
    `versions of ${name}`,
    `${worker(name)}/versions?per_page=${MAX_SECRET_CHAIN + 2}`,
    token
  );
  const items = listedVersions(listed, name);
  assert.ok(
    items[0].id === versions[0].version_id,
    `${name} has a newer version than the one it serves`
  );
  return { key: `${deployment.id}/${versions[0].version_id}`, items };
}

/** Versions page in `body`: the first, newest first, each number once. */
export function listedVersions(body, name) {
  const items = body?.result?.items;
  assert.ok(
    (body?.result_info?.page ?? 1) === 1 &&
      Array.isArray(items) &&
      items.length > 0 &&
      items.every(
        ({ id, number }, index) =>
          VERSION_ID.test(id ?? '') &&
          Number.isSafeInteger(number) &&
          (index === 0 || number < items[index - 1].number)
      ),
    `versions of ${name} are unreadable`
  );
  return items;
}

async function readVersion({ token, name, fetchImpl }, id) {
  const { result: version } = await read(
    fetchImpl,
    `version of ${name}`,
    `${worker(name)}/versions/${id}`,
    token
  );
  assert.ok(
    version?.id === id && Number.isSafeInteger(version.number),
    `version of ${name} does not match its listing`
  );
  return version;
}

function releaseCommit(message, app) {
  const commit =
    typeof message === 'string' && message.startsWith(`${app} `)
      ? message.slice(app.length + 1)
      : message;
  return typeof commit === 'string' && COMMIT.test(commit) ? commit : null;
}

/**
 * The commit `head` was released from. A secret write leaves no message, so
 * this walks back through contiguous `secret` versions, each proven by script
 * etag to hold its parent's code, to the version that carries one. `items`
 * lists versions newest first; `readVersion(id)` reads one with its number.
 */
export async function releaseBehind({ name, app, head, items, readVersion }) {
  assert.ok(
    Number.isSafeInteger(head?.number),
    `version of ${name} has no number`
  );
  let version = head;
  for (let step = 0; version.annotations?.[TRIGGER] === 'secret'; step++) {
    assert.ok(
      step < MAX_SECRET_CHAIN,
      `${name} serves more than ${MAX_SECRET_CHAIN} secret versions past its release`
    );
    const parentEntry = items.find(
      ({ number }) => number === version.number - 1
    );
    assert.ok(
      VERSION_ID.test(parentEntry?.id ?? ''),
      `${name} version ${version.number} has no listed parent`
    );
    const parent = await readVersion(parentEntry.id);
    const etag = version.resources?.script?.etag;
    assert.ok(
      parent.number === version.number - 1 &&
        typeof etag === 'string' &&
        etag.length > 0 &&
        parent.resources?.script?.etag === etag,
      `${name} version ${version.number} does not carry the code of version ${version.number - 1}`
    );
    version = parent;
  }
  const commit = RELEASE_TRIGGERS.has(version.annotations?.[TRIGGER])
    ? releaseCommit(version.annotations?.[MESSAGE], app)
    : null;
  assert.ok(
    commit,
    `${name} version ${version.number} names no release commit`
  );
  return commit;
}

/**
 * The commit the one settled version serving `name` was released from. Two
 * reads of the deployment and version list around the walk must agree.
 */
export async function floorRelease({
  token,
  name,
  app,
  fetchImpl = fetch,
  now = Date.now,
}) {
  const request = { token, name, fetchImpl, now };
  const { key, items } = await onlyVersion(request);
  const version = await readVersion(request, items[0].id);
  assert.ok(
    version.number === items[0].number,
    `version of ${name} does not match its listing`
  );
  const commit = await releaseBehind({
    name,
    app,
    head: version,
    items,
    readVersion: (id) => readVersion(request, id),
  });
  const again = await onlyVersion(request);
  assert.ok(
    again.key === key && again.items[0].id === items[0].id,
    `${name} changed its serving deployment while its release was read`
  );
  return commit;
}

/**
 * Refuses unless every slot verifier in `floors` serves a release that
 * contains its floor. `contains(ancestor, commit)` answers ancestry.
 */
export async function assertSlotFloors(
  floors,
  { token, fetchImpl, now, contains, log }
) {
  for (const { worker: name, app, floor } of floors) {
    const commit = await floorRelease({ token, name, app, fetchImpl, now });
    assert.ok(
      contains(floor, commit),
      `${name} serves a release not shown to contain ${floor}; it would ignore the accept-only slot`
    );
    log(`slot verifier ${name} serves ${commit}`);
  }
}
