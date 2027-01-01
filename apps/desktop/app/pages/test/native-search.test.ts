import { expect, test } from 'bun:test';
import { APP_IDS, type AppId } from '../../src/shared/apps/list';
import { isAvailable } from '../../src/shared/apps/native-availability';
import { findTiles } from '../../src/shared/apps/search';
import { appsFirst, sectionsFor } from '../src/ui/routes/search/model';

test('search keeps one local shortcut and the separate team chat', () => {
  const pins = ['git', 'lumen', 'chat', 'notes', 'chat'] as const;
  const visible: AppId[] = [
    'lumen',
    'chat',
    'notes',
    ...APP_IDS.filter(
      (app) => !['lumen', 'notes', 'chat', 'git'].includes(app)
    ),
  ];
  expect(appsFirst(pins)).toEqual(visible);
  expect(
    sectionsFor(' ', [], pins, 'vi')[0]?.rows.map((row) => row.app)
  ).toEqual(visible);
});

test('private search removes unavailable results before taking the first four', () => {
  let refilled = false;
  for (const language of ['en', 'vi'] as const) {
    for (const typed of [
      'l',
      'r',
      'n',
      'Lumen',
      'Research',
      'nghien cuu',
      'chat',
    ]) {
      const tiles = findTiles(typed, language);
      const all = tiles.map(({ app }) => app);
      const rest = tiles
        .filter(({ app }) => isAvailable(app))
        .map(({ app, isHere }) => (isHere ? 'lumen' : app));
      const visible = sectionsFor(typed, [], [], language).flatMap(({ rows }) =>
        rows.map(({ app }) => app)
      );
      expect(visible).toEqual(rest.slice(0, 4));
      if (rest.length >= 4 && all.slice(0, 4).some((app) => !isAvailable(app)))
        refilled = true;
    }
  }
  expect(refilled).toBe(true);
});

test('all names find one row for Mira without another destination', () => {
  for (const language of ['en', 'vi'] as const)
    for (const name of [
      'Mira',
      'Lumen',
      'Ask Lumen',
      'Hỏi Lumen',
      'chat',
      'research',
    ]) {
      const rows = sectionsFor(name, [], [], language)[0]?.rows ?? [];
      expect(rows.filter((row) => row.app === 'lumen')).toHaveLength(1);
      expect(rows.some(({ app }) => app === 'research' || app === 'mira')).toBe(
        false
      );
    }
});
