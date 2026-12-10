import { expect, it } from 'vitest';
import { makeElement } from '../testing/fixtures';
import type { WhiteboardSnapshot } from '../types';
import { reconcileSnapshot } from './reconcile-snapshot';

it('preserves new strokes, selects the higher version then lower nonce, and respects deletions on old and new boards', () => {
  const legacy = makeElement('omitted');
  const shared = makeElement('updated');
  const tied = makeElement('tied');
  const removed = makeElement('deleted');
  const base = {
    elements: [shared, tied, removed, legacy],
    appState: { gridSize: 20, viewBackgroundColor: 'white' },
  } as WhiteboardSnapshot;
  const local = {
    elements: [
      legacy,
      { ...shared, version: 2 },
      { ...tied, version: 3, versionNonce: 10 },
      { ...removed, version: 2, isDeleted: true },
      makeElement('local'),
    ],
    appState: { gridSize: 20, viewBackgroundColor: 'blue' },
  } as WhiteboardSnapshot;
  const stored = {
    elements: [
      { ...shared, version: 3 },
      { ...tied, version: 3, versionNonce: 2 },
      removed,
      makeElement('remote'),
    ],
    appState: { gridSize: 32, viewBackgroundColor: 'white' },
  } as WhiteboardSnapshot;
  const result = reconcileSnapshot(base, local, stored);
  expect(result.elements?.map((el) => el.id).sort()).toEqual([
    'deleted',
    'local',
    'remote',
    'tied',
    'updated',
  ]);
  expect(result.elements).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: 'updated', version: 3 }),
      expect.objectContaining({ id: 'tied', versionNonce: 2 }),
      expect.objectContaining({ id: 'deleted', isDeleted: true }),
    ])
  );
  expect(result.appState).toMatchObject({
    gridSize: 32,
    viewBackgroundColor: 'blue',
  });
});
