import assert from 'node:assert/strict';
import test from 'node:test';
import { outOfBackups } from '../src/main/out-of-backups.ts';

test('a folder that is out of the backups is not marked again', async () => {
  let marks = 0;
  await outOfBackups('/x', {
    exclude: async () => void marks++,
    isExcluded: async () => true,
  });
  assert.equal(marks, 0);
});

test('the mark counts at once, also while macOS is still busy with it', async () => {
  let isMarked = false;
  await outOfBackups(
    '/x',
    {
      exclude: () => {
        isMarked = true;
        return new Promise(() => {});
      },
      isExcluded: async () => isMarked,
    },
    60_000
  );
  assert.ok(isMarked);
});

test('without a mark nothing goes on', async () => {
  const isExcluded = async () => false;
  await assert.rejects(
    outOfBackups('/x', { exclude: async () => {}, isExcluded })
  );
  await assert.rejects(
    outOfBackups('/x', {
      exclude: () => Promise.reject(new Error('refused')),
      isExcluded,
    })
  );
  await assert.rejects(
    outOfBackups('/x', { exclude: () => new Promise(() => {}), isExcluded }, 1)
  );
});

test('a question that fails is no yes', async () => {
  await assert.rejects(
    outOfBackups('/x', {
      exclude: async () => {},
      isExcluded: () => Promise.reject(new Error('refused')),
    })
  );
});
