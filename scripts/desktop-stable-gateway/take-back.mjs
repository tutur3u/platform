// Usage: take-back.mjs VERSION, with GH_TOKEN, after an offer that did not end well.
// Starts the workflow that withdraws a version, and waits until neither list
// names it. It has no access to what is published itself.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { isVersion } from './publication.mjs';

export const WITHDRAWAL = 'desktop-stable-withdraw.yaml';
const PUBLIC = 'https://tuturuuu.com/desktop/download/';
const LOOKS = 40;
const BETWEEN = 15_000;
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

/** False only if both lists are readable and name another version. */
async function isOffered(version, send) {
  try {
    const names = await Promise.all(
      ['native/releases.json', 'latest.json'].map(async (path) => {
        const answer = await send(PUBLIC + path, {
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(20_000),
        });
        const list = answer.status === 200 ? await answer.json() : {};
        return list.currentRelease ?? list.version;
      })
    );
    return names.some((name) => typeof name !== 'string' || name === version);
  } catch {
    return true;
  }
}

async function start(version, token, send) {
  const answer = await send(
    `https://api.github.com/repos/tutur3u/platform/actions/workflows/${WITHDRAWAL}/dispatches`,
    {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ ref: 'main', inputs: { version } }),
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
}

/**
 * Withdrawing twice does no harm, so an unclear answer is asked again. The lists
 * may not show a release whose offer got stuck, so it is always started.
 */
export async function takeBack(
  version,
  { token, send = fetch, wait = pause, log = console.log }
) {
  assert.ok(isVersion(version), 'No version');
  let isStarted = false;
  for (let look = 0; look < LOOKS; look++) {
    if (!isStarted || look % 10 === 9)
      try {
        await start(version, token, send);
        isStarted = true;
        log(`Started the withdrawal of ${version}`);
      } catch (error) {
        log(`The withdrawal did not start: ${error.message}`);
      }
    await wait(BETWEEN);
    if (isStarted && !(await isOffered(version, send))) return;
  }
  throw new Error(`${version} MAY STILL BE OFFERED. Withdraw it by hand now.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [version] = process.argv.slice(2);
  await takeBack(version, { token: process.env.GH_TOKEN });
  console.log(`${version} is offered no more`);
}
