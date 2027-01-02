// Usage: take-back.mjs VERSION, with GH_TOKEN, in the daily run.
// Starts the workflow that withdraws a version, and waits until that run is green
// and the public history says that the version was taken back. It has no access to
// what is published itself.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { confirmBack } from '../desktop-nightly-gateway/client.mjs';
import { takeBackBy } from '../desktop-nightly-gateway/taken-back.mjs';

export const WITHDRAWAL = 'desktop-nightly-withdraw.yaml';

export async function takeBack(version, { asked, send = fetch, ...how }) {
  assert.match(version ?? '', /^1\.1\.\d{8}$/u, 'No version');
  await takeBackBy(
    {
      ...{ workflow: WITHDRAWAL, title: 'Withdraw Tuturuuu (Nightly)' },
      ...{ version, asked },
      isBack: async () => {
        await confirmBack(version, send);
        return true;
      },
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
