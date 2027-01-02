// Starts the workflow that withdraws a version, and says that it is back only when
// that run is green and the public list says so. A list that is missing or names
// another version proves nothing: a stuck offer could still come out.
const API = 'https://api.github.com/repos/tutur3u/platform/actions/workflows/';
const LOOKS = 40;
const BETWEEN = 15_000;
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

async function github(path, token, send, body) {
  const answer = await send(API + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
    },
    body: body && JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`);
  return body ? null : answer.json();
}

/**
 * `title` is the name of the run, which ends with `asked`, the number of the run
 * that asks. So an older green withdrawal is never taken for this one.
 * `isBack` reads the public lists, and an error counts as no.
 */
export async function takeBackBy(
  { workflow, title, version, asked, isBack },
  { token, send = fetch, wait = pause, log = console.log }
) {
  if (!/^[1-9]\d{0,19}$/u.test(asked ?? '')) throw new Error('Who asks?');
  const wanted = `${title} ${version} ${asked}`;
  let isStarted = false;
  const isGreen = async () => {
    const { workflow_runs: runs } = await github(
      `${workflow}/runs?branch=main&event=workflow_dispatch&per_page=50`,
      token,
      send
    );
    return runs.some(
      (run) =>
        run.display_title === wanted &&
        run.status === 'completed' &&
        run.conclusion === 'success'
    );
  };
  for (let look = 0; look < LOOKS; look++) {
    // Withdrawing twice does no harm, so an unclear answer is asked again.
    if (!isStarted || look % 10 === 9)
      try {
        const inputs = { version, asked };
        await github(`${workflow}/dispatches`, token, send, {
          ref: 'main',
          inputs,
        });
        isStarted = true;
        log(`Started the withdrawal of ${version}`);
      } catch (error) {
        log(`The withdrawal did not start: ${error.message}`);
      }
    await wait(BETWEEN);
    try {
      if (isStarted && (await isGreen()) && (await isBack())) return;
    } catch (error) {
      log(`Not clear yet: ${error.message}`);
    }
  }
  throw new Error(`${version} MAY STILL BE OFFERED. Withdraw it by hand now.`);
}
