import { expect, test } from 'bun:test';
import type { LookState } from '../../src/shared/theme/calls';
import {
  changesOf,
  type Now,
  stillToUndo,
  type USUAL,
  usualOf,
} from '../src/ui/app/settings/look-defaults';

const usual: Pick<LookState, keyof typeof USUAL | 'packedIcon'> = {
  ...usualOf({ packedIcon: 'neon' }),
  packedIcon: 'neon',
};

test('as the app comes there is nothing to restore', () => {
  expect(changesOf(usual)).toEqual([]);
  // Where the app has no other icon, that is no change either.
  expect(changesOf({ ...usual, icon: null, badge: null })).toEqual([]);
});

test('each change goes back alone, and the way back has a theme before its changes', () => {
  const edit = { corners: 'straight' } as const;
  const changes = changesOf({
    ...usual,
    ...{ mode: 'dark', theme: 'matcha', edit, badge: true },
  });
  expect(changes.map((change) => change.usual)).toEqual([
    { mode: 'system' },
    { theme: 'sorbet' },
    { edit: null },
    { badge: false },
  ]);
  expect(changes.map((change) => change.was)).toEqual([
    { mode: 'dark' },
    { theme: 'matcha' },
    { edit },
    { badge: true },
  ]);
});

test('the icon goes back to the one that the app packs', () => {
  const [change, ...others] = changesOf({ ...usual, icon: 'night-sky' });
  expect(others).toEqual([]);
  expect(change).toEqual({
    usual: { icon: 'neon' },
    was: { icon: 'night-sky' },
  });
});

test('Undo leaves alone what was chosen since then, and a theme that is gone', () => {
  const own = 'own-1' as const;
  const edit = { corners: 'straight' } as const;
  const changes = changesOf({
    ...usual,
    ...{ mode: 'dark', theme: own, edit, textSize: '120' },
  });
  const names = (now: Partial<Now>) =>
    stillToUndo(changes, { ...usual, own: [], ...now }).flatMap(({ was }) =>
      Object.keys(was)
    );
  const mine = [{ id: own, name: 'Mine' }] as unknown as Now['own'];
  expect(names({ own: mine })).toEqual(['mode', 'textSize', 'theme', 'edit']);
  // Deleted in between: its changes would land on another theme.
  expect(names({})).toEqual(['mode', 'textSize']);
  // Chosen since: another theme, and light.
  expect(names({ own: mine, theme: 'matcha' })).toEqual(['mode', 'textSize']);
  expect(names({ own: mine, mode: 'light' })).toEqual([
    ...['textSize', 'theme', 'edit'],
  ]);
});
