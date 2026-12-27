import { realpathSync } from 'node:fs';
import {
  appendFileSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { assertContents, assertFiles } from './verify/contents.mjs';
import { makeCanary } from './make.mjs';
import { writeNews } from './news.mjs';
import { buildNumber, engine, manifest } from './ci-pin.mjs';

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
    source: process.env.GITHUB_SHA,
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
    number: Number(build),
    at: new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z'),
  });
} else if (mode === 'pack') {
  const app = join(root, 'release/mac-arm64/Tuturuuu (Canary).app');
  await assertContents(app);
  await assertFiles(app, { withoutEngine: true });
  const transport = join(temp, 'Tuturuuu.app');
  renameSync(app, transport);
  const digest = await packMacosBundle(transport, join(temp, 'unsigned'));
  const size = statSync(
    join(temp, 'unsigned/Tuturuuu-macos-unsigned.tar')
  ).size;
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    'manifest=' + manifest(size, digest) + '\n'
  );
  appendFileSync(process.env.GITHUB_OUTPUT, 'size=' + size + '\n');
  appendFileSync(process.env.GITHUB_OUTPUT, 'sha256=' + digest + '\n');
} else throw new Error('Unknown Canary build stage');
