import { realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeCanary } from './make.mjs';
import { writeNews } from './news.mjs';
import { buildNumber, engine } from './ci-pin.mjs';
import { addTo } from './licences.mjs';
import { longVersion } from './shown.mjs';

const temp = process.env.RUNNER_TEMP;
const folder = join(temp, 'canary');
if (realpathSync(process.cwd()) !== realpathSync(folder))
  throw new Error('Expected staged source');
const root = 'apps/desktop/app';
const build = buildNumber();
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const builder = join(root, 'packaging/electron-builder.json');
const mode = process.argv[2];
if (mode === 'make') {
  await makeCanary({
    ...engine,
    id: 'com.tuturuuu.desktop.canary',
    certificate: 'developer-id',
    source: process.env.CANARY_SOURCE ?? process.env.GITHUB_SHA,
    folder,
    engine: null,
  });
  const config = read(builder);
  config.mac.extendInfo.TuturuuuBuild = build;
  writeFileSync(builder, JSON.stringify(config, null, 2) + '\n');
} else if (mode === 'news') {
  const all = join(folder, 'news-history');
  await writeNews(folder, all, {
    version: read(join(root, 'package.json')).version,
    shown: await longVersion(
      folder,
      process.env.CANARY_DAY,
      process.env.CANARY_COUNT
    ),
    number: Number(build),
    at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
  });
} else if (mode === 'licences') addTo(root);
else throw new Error('Unknown Canary build stage');
