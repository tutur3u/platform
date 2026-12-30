// Usage: news.mjs FOLDER
// Writes the version, the build and the time of this release into the copy that
// `make.mjs` made. "What's new" and "About" read them from there. Run it after
// the tests of the app, which expect a source without builds, and before the
// app and its pages are built.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeNews } from '../desktop-canary/template/desktop-canary/news.mjs';
import { buildFor } from './contract.mjs';

const APP = 'apps/desktop/app';

/** Version 1.0 left no record of itself, so this release is the first one. */
export function stampNews(folder, now = new Date()) {
  const { version } = JSON.parse(
    readFileSync(join(folder, APP, 'package.json'), 'utf8')
  );
  const earlier = join(folder, 'news-history');
  mkdirSync(earlier);
  return writeNews(folder, earlier, {
    version,
    number: Number(buildFor(version)),
    at: now.toISOString().replace(/\.\d{3}Z$/u, 'Z'),
    first: true,
  });
}

/** `built` is the text of `dist/shared/news/built.js`, or of a whole archive. */
export function assertStamped(built, version) {
  const [, list = ''] = built.split('export const BUILT = ');
  const head = list.slice(0, 200);
  const found = [
    /"version"\s*:\s*"([^"]*)"/u,
    /"number"\s*:\s*(\d+)/u,
    /"at"\s*:\s*"([^"]*)"/u,
  ].map((rule) => rule.exec(head)?.[1]);
  if (
    found[0] !== version ||
    found[1] !== buildFor(version) ||
    Number.isNaN(Date.parse(found[2] ?? ''))
  )
    throw new Error('The app does not know its own version, build and time');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [given, ...rest] = process.argv.slice(2);
  if (!given || rest.length) throw new Error('The made source is required');
  const [build] = await stampNews(resolve(given));
  console.log(
    `Build ${build.number} of ${build.at}, ${build.changes.length} changes`
  );
}
