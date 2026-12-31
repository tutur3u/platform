// Usage: record.mjs NUMBER SOURCE AT [SHOWN]
// Adds the build NUMBER to `history/` once people have it. SOURCE is the commit
// that it was made from, and AT is when, such as 2026-12-25T06:41:55Z. SHOWN is
// the version that people read, if the build says one. The next
// Canary tells only what no build in `history/` has told, so without this record
// it tells the same changes again. Add the records in the order of the builds.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { newsOf, writeNews } from './template/desktop-canary/news.mjs';

const APP = 'apps/desktop/app';
const root = resolve(import.meta.dirname, '../..');
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' });

export async function record({ number, source, at, shown, history }) {
  if (!/^[a-f0-9]{40}$/u.test(source ?? ''))
    throw new Error('The whole commit of the build is required');
  const folder = mkdtempSync(join(tmpdir(), 'canary-record-'));
  try {
    const files = git(
      'ls-tree',
      '-r',
      '--name-only',
      source,
      `${APP}/src/shared/news`,
      // It says which versions people may read. An older source has none.
      `${APP}/src/shared/version.ts`
    );
    for (const file of files.split('\n').filter(Boolean)) {
      let text = git('show', `${source}:${file}`);
      for (const [from, to] of newsOf('canary')[file] ?? [])
        text = text.replace(from, () => to);
      mkdirSync(dirname(join(folder, file)), { recursive: true });
      writeFileSync(join(folder, file), text);
    }
    const { version } = JSON.parse(
      git('show', `${source}:${APP}/package.json`)
    );
    const [build] = await writeNews(folder, history, {
      version,
      shown,
      number,
      at,
    });
    const place = join(history, `${number}`);
    mkdirSync(place, { recursive: true });
    copyFileSync(
      join(folder, 'news-build/build.json'),
      join(place, 'build.json')
    );
    return build;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [number, source, at, shown, ...rest] = process.argv.slice(2);
  if (!at || rest.length)
    throw new Error('Usage: record.mjs NUMBER SOURCE AT [SHOWN]');
  const { changes } = await record({
    number: Number(number),
    source,
    at,
    shown,
    history: join(import.meta.dirname, 'history'),
  });
  console.log(`Build ${number}: ${changes.map(({ id }) => id).join(', ')}`);
}
