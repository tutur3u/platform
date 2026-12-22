import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The published-credits database binding. The hosted publisher otherwise
 * refuses any change to a Worker's binding names, so this module admits one
 * change only: api-core may gain `CREDITS_HYPERDRIVE`, a Hyperdrive binding
 * whose id the attested seal emits. A bound id never changes and the binding
 * is never dropped by a publish.
 */
export const CREDITS_BINDING = 'CREDITS_HYPERDRIVE';
const FAMILY = 'api-core';
const ID = /^[0-9a-f]{32}$/u;
const CHANGED = 'Credits binding would change';

function checkedId(family, entry, fields) {
  assert.ok(
    family === FAMILY &&
      entry !== null &&
      typeof entry === 'object' &&
      Object.keys(entry).sort().join() === fields &&
      entry.type === 'hyperdrive' &&
      typeof entry.id === 'string' &&
      ID.test(entry.id) &&
      !/^0+$/u.test(entry.id),
    'Credits binding refused'
  );
  return entry.id;
}

/** The id a build emits, or undefined when the build has no such binding. */
export function emittedCreditsId(family, env) {
  const entry = env?.[CREDITS_BINDING];
  return entry === undefined ? undefined : checkedId(family, entry, 'id,type');
}

/** The id the sealed build in `dir` emits. */
export function sealedCreditsId(family, dir) {
  const emitted = JSON.parse(
    readFileSync(
      join(dir, 'output/v1/workers/default/worker.config.json'),
      'utf8'
    )
  );
  return emittedCreditsId(family, emitted.env);
}

/** The id a provider version binds, or undefined when it binds none. */
export function boundCreditsId(family, bindings) {
  const entry = bindings[CREDITS_BINDING];
  return entry === undefined
    ? undefined
    : checkedId(family, entry, 'id,name,type');
}

/** Adds the binding to `bindings`, or requires the bound id to be `id`. */
export function updateCreditsBinding(bindings, family, id) {
  if (id === undefined) return bindings;
  const next = { name: CREDITS_BINDING, type: 'hyperdrive', id };
  checkedId(family, next, 'id,name,type');
  const bound = boundCreditsId(family, bindings);
  assert.ok(bound === undefined || bound === id, CHANGED);
  bindings[CREDITS_BINDING] = next;
  return bindings;
}

/** The upload configuration entry for one emitted Hyperdrive binding. */
export function creditsUpload(family, name, entry, live) {
  assert.ok(name === CREDITS_BINDING, 'Unsupported emitted binding type');
  const id = checkedId(family, entry, 'id,type');
  assert.ok(checkedId(family, live, 'id,name,type') === id, CHANGED);
  return [{ binding: name, id }];
}
