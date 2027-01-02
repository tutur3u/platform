// Usage: take-back.mjs VERSION, with GH_TOKEN, after an offer that did not end well.
// Starts the workflow that withdraws a version, and waits until that run is green and
// both public lists name one other release. The run itself ends green only if the
// gateway has the version on its lasting list of withdrawn ones.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { readList } from '../desktop-nightly-gateway/connect.mjs';
import { takeBackBy } from '../desktop-nightly-gateway/taken-back.mjs';
import { isVersion } from './publication.mjs';

export const WITHDRAWAL = 'desktop-stable-withdraw.yaml';
const PUBLIC = 'https://tuturuuu.com/desktop/download/';

async function isBack(version, send) {
  const feed = await readList(`${PUBLIC}native/releases.json`, send);
  const latest = await readList(`${PUBLIC}latest.json`, send);
  return (
    /^1\.1\.\d{1,2}$/u.test(latest.version ?? '') &&
    latest.version !== version &&
    feed.currentRelease === latest.version
  );
}

export async function takeBack(version, { asked, send = fetch, ...how }) {
  assert.ok(isVersion(version), 'No version');
  await takeBackBy(
    {
      ...{ workflow: WITHDRAWAL, title: 'Withdraw Tuturuuu Stable' },
      ...{ version, asked },
      isBack: () => isBack(version, send),
    },
    { send, ...how }
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version] = process.argv.slice(2);
  const { GH_TOKEN: token, GITHUB_RUN_ID: asked } = process.env;
  await takeBack(version, { token, asked });
  console.log(`${version} is offered no more`);
}
