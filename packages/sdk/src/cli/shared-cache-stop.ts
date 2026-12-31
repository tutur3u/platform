// Main marks a stop of all reuse with a public GitHub artifact, which needs no
// credential to read. The name comes from scripts/ci/turbo-snapshot-watch.js.
const STOP_URL =
  'https://api.github.com/repos/tutur3u/platform/actions/artifacts?per_page=100&name=turbo-watch-type-check-stop';

export type MainStop =
  | { state: 'none' }
  | { state: 'stopped'; run: number }
  | { state: 'unknown'; reason: string };

interface Artifact {
  expired?: boolean;
  workflow_run?: {
    head_branch?: string;
    head_repository_id?: number;
    id?: number;
    repository_id?: number;
  };
}

function refusal({ headers, status }: Response) {
  if (
    ![403, 429].includes(status) ||
    headers.get('x-ratelimit-remaining') !== '0'
  )
    return `GitHub answered ${status}`;
  const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
  const until = reset
    ? ` until ${new Date(reset).toISOString().slice(11, 16)} UTC`
    : '';
  return `GitHub's hourly request limit is used up${until}`;
}

/** Tells whether main has stopped reuse, and which run did. Never throws. */
export async function fetchMainStop(
  send: typeof fetch = fetch
): Promise<MainStop> {
  try {
    const response = await send(STOP_URL, {
      headers: { accept: 'application/vnd.github+json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { state: 'unknown', reason: refusal(response) };
    const { artifacts, total_count: total } = (await response.json()) as {
      artifacts: Artifact[];
      total_count: number;
    };
    // Anyone can upload this name from a fork, so only main's own runs count.
    const runs = artifacts.flatMap(({ expired, workflow_run: run }) =>
      !expired &&
      run?.id &&
      run.head_branch === 'main' &&
      run.head_repository_id === run.repository_id
        ? [run.id]
        : []
    );
    if (runs.length) return { state: 'stopped', run: Math.max(...runs) };
    return total === artifacts.length
      ? { state: 'none' }
      : { state: 'unknown', reason: 'GitHub listed only a part' };
  } catch {
    return { state: 'unknown', reason: 'GitHub could not be reached' };
  }
}
