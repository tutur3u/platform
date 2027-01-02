// Writes into the staged copy what this build is: its number, commit and engine,
// and the news that the approval names. It runs in the job without credentials.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { changeOnce } from '../desktop-dev/make.mjs';
import { IDENTIFIER, requestFrom, versionOf } from './contract.mjs';
import { requirePolicy, versionOfEngine } from './engine-pin.mjs';
import {
  approvedNews,
  assertApproved,
  assertOwnNews,
  changesOf,
  toldBefore,
  EMPTY,
  filled,
  nextBuild,
  shown,
} from './news.mjs';

const { engine } = requirePolicy();
const request = requestFrom(process.env);
const app = join(process.env.RUNNER_TEMP, 'nightly/apps/desktop/app');
const read = (file) => readFileSync(join(app, file), 'utf8');
const write = (file, text) => writeFileSync(join(app, file), text);
const change = (file, from, to) =>
  write(file, changeOnce(read(file), [from, to], file));
assert.ok(!existsSync(join(app, 'engine/lumen')));

const file = 'packaging/electron-builder.json';
const builder = JSON.parse(read(file));
assert.equal(builder.appId, IDENTIFIER);
assert.equal(builder.mac.identity, null);
Object.assign(builder.mac.extendInfo, {
  TuturuuuBuild: request.build,
  LumenDataFormat: engine.lumenFormat,
});
write(file, JSON.stringify(builder, null, 2) + '\n');

const source = {
  commit: request.source,
  engine: versionOfEngine(engine),
  format: Number(engine.lumenFormat),
};
change(
  'src/shared/build.ts',
  'export const SOURCE: Source = { commit: null, engine: null, format: null };',
  `export const SOURCE: Source = ${JSON.stringify(source)};`
);

const news = approvedNews(request);
const at = news?.at ?? new Date().toISOString().replace(/\.\d+Z$/u, 'Z');
const earlier = toldBefore({ at }, request.build);
const version = versionOf(request);
const { version: ofSource } = JSON.parse(read('package.json'));
change(
  'package.json',
  `"version": ${JSON.stringify(ofSource)}`,
  `"version": ${JSON.stringify(version)}`
);
const build = nextBuild(
  { version, number: request.build, at },
  await changesOf(app),
  earlier
);
if (news) assertApproved(build, news, request.build);
else assertOwnNews(build, request, earlier);
change('src/shared/news/built.ts', EMPTY, filled(shown(build, earlier)));
console.log(`PASS make with ${build.changes.length} new changes`);
