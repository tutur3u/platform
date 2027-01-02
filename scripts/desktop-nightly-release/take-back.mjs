// Usage: take-back.mjs VERSION, with GH_TOKEN, in the daily run.
// Starts the workflow that withdraws a version, and waits until the public list
// offers it no more. It has no access to what is published itself.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { REPOSITORY } from './contract.mjs';

export const WITHDRAWAL = 'desktop-nightly-withdraw.yaml';
const LIST = 'https://tuturuuu.com/desktop/nightly/latest/releases.json';
const LOOKS = 40;
const BETWEEN = 15_000;
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

/** False only if the list is readable and names another version, or is empty. */
async function isOffered(version, send) {
  try {
    const answer = await send(LIST, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (answer.status === 404) return false;
    if (answer.status !== 200) return true;
    const { currentRelease } = await answer.json();
    return typeof currentRelease !== 'string' || currentRelease === version;
  } catch {
    return true;
  }
}

async function start(version, token, send) {
  const answer = await send(
    `https://api.github.com/repos/${REPOSITORY}/actions/workflows/${WITHDRAWAL}/dispatches`,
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
 * Withdrawing twice does no harm, so an unclear answer is asked again. The list
 * may not show a version whose offer got stuck, so it is always started.
 */
export async function takeBack(
  version,
  { token, send = fetch, wait = pause, log = console.log }
) {
  assert.match(version ?? '', /^1\.1\.\d{8}$/u, 'No version');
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
