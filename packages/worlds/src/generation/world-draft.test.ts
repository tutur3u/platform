import assert from 'node:assert/strict';
import test from 'node:test';
import { objectBounds } from '../runtime.ts';
import { generationLimits } from './contract.ts';
import { parseWorldDraft } from './world-draft.ts';

const id = 'fixture-world';
const asset = { id: 'asset-1', kind: 'model', digest: 'a'.repeat(64) } as const;
const object = {
  id: 'object-1',
  kind: 'fixture',
  x: 9,
  z: 2,
  width: 4,
  depth: 2,
  elevation: 0,
  heading: 90,
  assetId: asset.id,
} as const;
const spawn = { x: 0, z: 10, heading: 270 } as const;
const makeDraft = () => ({
  id,
  schemaVersion: 1,
  bounds: { width: 10, depth: 10 },
  assets: [{ ...asset }],
  objects: [{ ...object }],
  spawns: [{ ...spawn }],
});

test('normalizes into fresh geometry and asset metadata without retaining source references', () => {
  const input = makeDraft();
  const frozen = Object.freeze({
    ...input,
    debug: 'discarded',
    bounds: Object.freeze({ ...input.bounds, debug: true }),
    spawns: Object.freeze([Object.freeze({ ...spawn, debug: true })]),
    assets: Object.freeze([
      Object.freeze({ ...asset, url: 'https://example.invalid/asset' }),
    ]),
    objects: Object.freeze([Object.freeze({ ...object, debug: true })]),
  });
  const parsed = parseWorldDraft(frozen, id);
  assert.deepEqual(parsed, input);
  if (!parsed) throw new Error('Expected valid geometry');
  assert.deepEqual(objectBounds(parsed.objects[0]), {
    min: { x: 8, z: 0 },
    max: { x: 10, z: 4 },
  });
  parsed.bounds.width = 20;
  parsed.objects[0].x = 0;
  parsed.spawns[0].z = 0;
  parsed.assets[0].digest = 'b'.repeat(64);
  assert.deepEqual(parseWorldDraft(frozen, id), input);
});

test('rejects invalid draft envelopes', () => {
  const invalidEnvelopes = [
    null,
    [],
    {},
    { ...makeDraft(), schemaVersion: 2 },
    { ...makeDraft(), id: 'another-world' },
    { ...makeDraft(), bounds: { width: 0, depth: 10 } },
    {
      ...makeDraft(),
      bounds: { width: generationLimits.mapExtent + 1, depth: 10 },
    },
    { ...makeDraft(), bounds: { width: Infinity, depth: NaN } },
    { ...makeDraft(), spawns: [] },
    { ...makeDraft(), assets: null },
    { ...makeDraft(), objects: {} },
  ];
  for (const [index, value] of invalidEnvelopes.entries()) {
    assert.equal(parseWorldDraft(value, id), null, `envelope ${index}`);
  }
});

test('rejects invalid object geometry or asset references', () => {
  const overrides = [
    { x: 9.001 },
    { z: 1.999 },
    { heading: 0 },
    { x: -1 },
    { z: NaN },
    { width: 0 },
    { depth: Infinity },
    { elevation: -1 },
    { elevation: generationLimits.mapExtent + 1 },
    { heading: 45 },
    { id: '_invalid' },
    { assetId: 'missing-model' },
    { assetId: null },
    { kind: 'unknown' },
  ];
  for (const [index, override] of overrides.entries()) {
    assert.equal(
      parseWorldDraft(
        { ...makeDraft(), objects: [{ ...object, ...override }] },
        id
      ),
      null,
      `object override ${index}`
    );
  }
});

test('rejects invalid spawn geometry', () => {
  const overrides = [
    { x: -0.001 },
    { z: 10.001 },
    { x: Infinity },
    { z: NaN },
    { heading: 360 },
    { heading: '90' },
  ];
  for (const [index, override] of overrides.entries()) {
    assert.equal(
      parseWorldDraft(
        { ...makeDraft(), spawns: [{ ...spawn, ...override }] },
        id
      ),
      null,
      `spawn override ${index}`
    );
  }
});

test('rejects invalid asset metadata', () => {
  const overrides = [
    { id: 'asset/path' },
    { digest: 'A'.repeat(64) },
    { digest: 'a'.repeat(63) },
    { kind: 'script' },
  ];
  for (const [index, override] of overrides.entries()) {
    assert.equal(
      parseWorldDraft(
        { ...makeDraft(), assets: [{ ...asset, ...override }] },
        id
      ),
      null,
      `asset override ${index}`
    );
  }
});

test('rejects duplicate IDs within their own collections', () => {
  assert.equal(
    parseWorldDraft({ ...makeDraft(), assets: [asset, asset] }, id),
    null
  );
  assert.equal(
    parseWorldDraft({ ...makeDraft(), objects: [object, object] }, id),
    null
  );
});

test('accepts exact collection and map limits and rejects a single extra item', () => {
  const draft = {
    ...makeDraft(),
    bounds: {
      width: generationLimits.mapExtent,
      depth: generationLimits.mapExtent,
    },
    objects: Array.from({ length: generationLimits.objectCount }, (_, i) => ({
      ...object,
      id: `object-${i}`,
      assetId: 'asset-0',
    })),
    assets: Array.from({ length: generationLimits.assetCount }, (_, i) => ({
      ...asset,
      id: `asset-${i}`,
    })),
    spawns: Array.from({ length: generationLimits.spawnCount }, () => spawn),
  };
  assert.deepEqual(parseWorldDraft(draft, id), draft);
  assert.equal(
    parseWorldDraft({ ...draft, objects: [...draft.objects, object] }, id),
    null
  );
  assert.equal(
    parseWorldDraft({ ...draft, assets: [...draft.assets, asset] }, id),
    null
  );
  assert.equal(
    parseWorldDraft({ ...draft, spawns: [...draft.spawns, spawn] }, id),
    null
  );
});
