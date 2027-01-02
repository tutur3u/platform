// Whether a signed Nightly may still go out. Chat and sharing are tried after it was
// signed, so all of this is read again right before the offer: whether Canary took
// the commit back, and whether what allowed the signature still holds.
import assert from 'node:assert/strict';
import { canaryOffers, githubReader } from '../desktop-line/canary.mjs';
import {
  assertStanding,
  STANDING,
} from '../desktop-nightly-release/standing.mjs';
import { readMain } from './connect.mjs';

const APPROVALS = 'scripts/desktop-nightly-release/approvals';

export async function mayStillGoOut(
  { version, source },
  env,
  {
    read = githubReader(env.GITHUB_TOKEN),
    offers = canaryOffers,
    send = fetch,
    now = Date.now,
  } = {}
) {
  assert.match(source ?? '', /^[a-f0-9]{40}$/u, 'Unknown commit');
  for await (const offer of offers(read))
    assert.ok(
      offer.commit !== source || !offer.withdrawn,
      'Canary took this commit back'
    );
  // A build has a file of its own, or the rule that stands in for one.
  const files = await read(`contents/${APPROVALS}?ref=main`);
  assert.ok(Array.isArray(files), 'The approvals are not readable');
  const build = version.split('.')[2];
  if (files.some(({ name }) => name === `${build}.json`)) return;
  assertStanding(JSON.stringify(await readMain(STANDING, env, send)), now());
}
