// Usage: forget.mjs NAME, with GH_TOKEN, in the run that made the artifact NAME.
// Deletes the opened files of an offer. Anybody signed in at GitHub could get them
// there for a day, also if the offer was refused.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

export async function forget(name, { GH_TOKEN, GITHUB_RUN_ID }, send = fetch) {
  const ask = async (path, method = 'GET') => {
    const answer = await send(
      `https://api.github.com/repos/tutur3u/platform/actions/${path}`,
      {
        method,
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${GH_TOKEN}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      }
    );
    assert.ok(answer.ok, `GitHub answered ${answer.status}`);
    return answer;
  };
  const list = `runs/${GITHUB_RUN_ID}/artifacts?per_page=100`;
  const mine = async () =>
    (await (await ask(list)).json()).artifacts.filter(
      (one) => one.name === name
    );
  for (const { id } of await mine()) await ask(`artifacts/${id}`, 'DELETE');
  assert.deepEqual(await mine(), [], 'The opened files are still there');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [name] = process.argv.slice(2);
  assert.match(name ?? '', /^(?:nightly|stable)-offer-\d+$/u, 'Which files?');
  await forget(name, process.env);
  console.log('the opened files are gone');
}
