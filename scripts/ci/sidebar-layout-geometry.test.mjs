import assert from 'node:assert/strict';
import test from 'node:test';
import { ICON_TOLERANCE, maxShift, moved } from './sidebar-layout-geometry.mjs';

const box = (x, y, width = 16, height = 16) => ({ x, y, width, height });

test('motion inside the icon tolerance is stable, and the boundary is exclusive', () => {
  assert.equal(ICON_TOLERANCE, 0.01);
  assert.equal(moved(box(0, 0), box(ICON_TOLERANCE, 0)), false);
  assert.equal(moved(box(0, 0), box(0, 0)), false);
  assert.equal(moved(box(0, 0), box(ICON_TOLERANCE + 0.02, 0)), true);
});

test('a missing box counts as movement', () => {
  assert.equal(moved(undefined, box(0, 0)), true);
  assert.equal(moved(box(0, 0), null), true);
});

test('a size change counts as movement when the origin is unchanged', () => {
  assert.equal(moved(box(1, 2, 16, 16), box(1, 2, 20, 16)), true);
  assert.equal(moved(box(1, 2, 16, 16), box(1, 2, 16, 15.98)), true);
});

test('maxShift is the largest axis delta and ignores size', () => {
  assert.equal(
    maxShift(
      { logo: box(0, 0, 10, 10), nav: box(5, 5) },
      { logo: box(0, 3, 99, 99), nav: box(5, 5.004) }
    ),
    3
  );
  assert.equal(
    maxShift({ logo: box(0, 0, 10, 10) }, { logo: box(0, 0, 40, 40) }),
    0
  );
  assert.equal(maxShift({ edge: box(-2, 4) }, { edge: box(-5, 4) }), 3);
});

test('maxShift is zero when neither snapshot has an icon', () => {
  assert.equal(maxShift({}, {}), 0);
});
