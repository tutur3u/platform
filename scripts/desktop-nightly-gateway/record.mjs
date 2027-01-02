// Usage: record.mjs, in RUNNER_TEMP after `sign.mjs verify` has passed
// Says what the signing run has made: both files with size and checksum, and what
// the finished app says about itself. It sets the output `record`, which a job
// without any file or key sends to the gateway. It reads the app and never
// starts it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { archiveOf } from '../desktop-dev/audit.mjs';
import { parsePlist } from '../desktop-nightly/app-info.mjs';
import {
  IDENTIFIER,
  PRODUCT,
  requestFrom,
  versionOf,
} from '../desktop-nightly-release/contract.mjs';
import { buildsIn } from '../desktop-nightly-release/news.mjs';
import { SIGNED } from './client.mjs';
import { describe } from './connect.mjs';

/** The gateway takes no longer text, and neither does a variable of a job. */
const LONGEST = 60_000;

/** `info` is the app's Info.plist, and `news` the line that the build filled. */
export async function recordOf(folder, request, { info, news }) {
  assert.equal(info.CFBundleIdentifier, IDENTIFIER, 'Another app');
  assert.equal(info.TuturuuuBuild, request.build, 'Another build');
  const [told] = buildsIn(news);
  assert.equal(told?.version, versionOf(request), 'News of another build');
  return {
    schema: 1,
    app: info.CFBundleIdentifier,
    version: told.version,
    build: Number(request.build),
    source: request.source,
    macos: info.LSMinimumSystemVersion,
    zip: await describe(join(folder, SIGNED.zip)),
    dmg: await describe(join(folder, SIGNED.dmg)),
    news: told,
  };
}

/** Reads the app that `sign.mjs verify` has unpacked from the finished zip. */
export function appIn(folder) {
  const contents = join(folder, 'bundle', `${PRODUCT}.app`, 'Contents');
  const info = parsePlist(readFileSync(join(contents, 'Info.plist')));
  const read = archiveOf(
    readFileSync(join(contents, 'Resources/app.asar')),
    info.ElectronAsarIntegrity['Resources/app.asar'].hash
  );
  return { info, news: read('dist/shared/news/built.js') };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const folder = process.env.RUNNER_TEMP;
  const made = await recordOf(folder, requestFrom(process.env), appIn(folder));
  const text = JSON.stringify(made);
  assert.ok(Buffer.byteLength(text) <= LONGEST, 'The news are too long');
  await appendFile(process.env.GITHUB_OUTPUT, `record=${text}\n`);
}
