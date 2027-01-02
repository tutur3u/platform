// The 72 hours of a release stand in Nightly's public history, which Nightly's own
// gateway writes. GitHub knows something else about the same build, which that
// gateway can't change: when a green run has signed it.
import assert from 'node:assert/strict';
import { LIVED } from './publication.mjs';

const RUNS =
  'https://api.github.com/repos/tutur3u/platform/actions/workflows/desktop-preview-release.yaml/runs';

export async function assertSigned(
  { nightly, source },
  { GITHUB_TOKEN },
  { send = fetch, now = Date.now } = {}
) {
  const address = new URL(RUNS);
  const before = new Date(now() - LIVED).toISOString();
  const wanted = {
    ...{ branch: 'main', event: 'workflow_dispatch', status: 'success' },
    ...{ created: `<=${before}`, per_page: '100' },
  };
  for (const [name, value] of Object.entries(wanted))
    address.searchParams.set(name, value);
  const answer = await send(address, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${GITHUB_TOKEN}`,
    },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  assert.ok(answer.ok, `GitHub answered ${answer.status}`);
  const title = `nightly-sign ${nightly.split('.')[2]} ${source}`;
  const { workflow_runs: runs } = await answer.json();
  assert.ok(
    runs.some(
      (run) =>
        run.display_title === title &&
        run.head_branch === 'main' &&
        run.run_attempt === 1 &&
        run.conclusion === 'success' &&
        Date.parse(run.created_at) <= Date.parse(before)
    ),
    'No green run signed this Nightly 72 hours ago'
  );
}
