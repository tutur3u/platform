import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inFolder, setup, signedBuild, source } from './gateway.fixture.mjs';
import { APP } from './publication.mjs';
import { recordOf } from './record.mjs';

const first = signedBuild('27020201');
const request = { build: '27020201', source };
const info = {
  CFBundleIdentifier: APP,
  TuturuuuBuild: '27020201',
  LSMinimumSystemVersion: '13.0',
};
/** The line that the build fills, as the finished app has it. */
const built = (builds) =>
  `export const BUILT = JSON.parse(${JSON.stringify(JSON.stringify(builds))});\n`;
const news = built([first.made.news]);

test('the record says what the files and the app say', async () => {
  const world = await setup();
  await inFolder(first.files, async (folder) => {
    const made = await recordOf(folder, request, { info, news });
    assert.deepEqual(made, first.made);
    await world.record({ made });
    for (const change of [
      { info: { ...info, CFBundleIdentifier: 'com.tuturuuu.desktop' } },
      { info: { ...info, TuturuuuBuild: '27020202' } },
      { news: built([{ ...first.made.news, version: '1.1.27020202' }]) },
    ])
      await assert.rejects(
        recordOf(folder, request, { info, news, ...change })
      );
  });
});

test('the longest news that the page has told still fits', async () => {
  const folder = new URL(
    '../desktop-nightly-release/history/',
    import.meta.url
  );
  const text = readFileSync(new URL('26123102.json', folder), 'utf8');
  const told = JSON.parse(text);
  const longest = signedBuild('27020202');
  Object.assign(longest.made.news, { changes: told.changes });
  const world = await setup();
  await world.record(longest);
});
