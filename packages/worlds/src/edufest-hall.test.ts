import assert from 'node:assert/strict';
import test from 'node:test';
import { edufestHall } from './edufest-hall.ts';
import { parseWorldDraft } from './generation/world-draft.ts';
import { containsPoint, objectBounds, objectsAt } from './runtime.ts';

test('provides stable hall metadata, fixture identifiers and unobstructed spawns', () => {
  assert.equal(edufestHall.id, 'edufest-hall');
  assert.equal(edufestHall.schemaVersion, 1);
  assert.deepEqual(edufestHall.bounds, { width: 42, depth: 32.65 });
  assert.deepEqual(edufestHall.spawns, [{ x: 21, z: 31.35, heading: 180 }]);
  assert.deepEqual(edufestHall.assets, []);
  assert.deepEqual(
    edufestHall.objects.map(({ id }) => id),
    [
      ...Array.from(
        { length: 55 },
        (_, i) => `b${String(i + 1).padStart(2, '0')}`
      ),
      'stage',
    ]
  );
  for (const spawn of edufestHall.spawns) {
    assert.equal(containsPoint(edufestHall.bounds, spawn), true);
    assert.deepEqual(objectsAt(edufestHall, spawn), []);
  }
});

test('keeps all rotated footprints in bounds and parses into an independent copy', () => {
  for (const object of edufestHall.objects) {
    const { min, max } = objectBounds(object);
    assert.equal(containsPoint(edufestHall.bounds, min), true, object.id);
    assert.equal(containsPoint(edufestHall.bounds, max), true, object.id);
    assert.ok(objectsAt(edufestHall, object).includes(object), object.id);
  }
  const copy = parseWorldDraft(edufestHall, edufestHall.id);
  assert.deepEqual(copy, edufestHall);
  if (!copy) throw new Error('Expected a valid hall');
  assert.notEqual(copy.objects[0], edufestHall.objects[0]);
  copy.objects[0].x = 0;
  assert.equal(edufestHall.objects[0].x, 4.1);
});
