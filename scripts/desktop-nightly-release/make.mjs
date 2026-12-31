import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { requestFrom, IDENTIFIER } from './contract.mjs';
import { requirePolicy } from './engine-pin.mjs';
import { approvedBuilds, newsLiteral } from './news.mjs';
import { changeOnce } from '../desktop-dev/make.mjs';

const { engine } = requirePolicy();
const request = requestFrom(process.env);
const builds = approvedBuilds(request);
const app = join(process.env.RUNNER_TEMP, 'nightly/apps/desktop/app');
const read = (file) => readFileSync(join(app, file), 'utf8');
const write = (file, text) => writeFileSync(join(app, file), text);
assert.equal(JSON.parse(read('package.json')).version, builds[0].version);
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
const about = 'src/shared/build.ts';
const source = {
  commit: request.source,
  engine: engine.commit,
  format: Number(engine.lumenFormat),
};
write(
  about,
  changeOnce(
    read(about),
    [
      'export const SOURCE: Source = { commit: null, engine: null, format: null };',
      'export const SOURCE: Source = ' + JSON.stringify(source) + ';',
    ],
    about
  )
);
const news = 'src/shared/news/built.ts';
write(
  news,
  changeOnce(
    read(news),
    [
      'export const BUILT: readonly Build[] = [];',
      'export const BUILT: readonly Build[] = ' + newsLiteral(builds) + ';',
    ],
    news
  )
);
