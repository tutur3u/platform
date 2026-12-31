import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// The gates run against a real Git history; only GitHub's answers are faked.
export const API = 'https://api.github.com/repos/tutur3u/platform';
export const GENERATED = 'apps/gateway/src/web-routes.generated.json';
export const MIGRATION =
  'apps/database/supabase/migrations/20261207000000_new.sql';

export function repository() {
  const root = mkdtempSync(join(tmpdir(), 'meet-gates-'));
  const git = (args, options = {}) =>
    execFileSync('git', args, {
      cwd: join(root, 'work'),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    }).trim();
  mkdirSync(join(root, 'work'));
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'gates@example.test']);
  git(['config', 'user.name', 'gates']);
  git(['config', 'commit.gpgsign', 'false']);
  git(['config', 'core.hooksPath', '/dev/null']);
  const commit = (message, files, mode) => {
    for (const [path, content] of Object.entries(files)) {
      const full = join(root, 'work', path);
      mkdirSync(dirname(full), { recursive: true });
      if (content === null) rmSync(full);
      else if (mode === 'symlink') {
        rmSync(full, { force: true });
        symlinkSync(content, full);
      } else writeFileSync(full, content);
    }
    git(['add', '-A']);
    git(['commit', '-q', '--allow-empty', '-m', message]);
    return git(['rev-parse', 'HEAD']);
  };
  return { root, git, commit };
}

export const run = (sha, overrides = {}) => ({
  id: Number.parseInt(sha.slice(0, 6), 16),
  head_sha: sha,
  run_number: 5,
  run_attempt: 1,
  repository: { full_name: 'tutur3u/platform' },
  head_repository: { full_name: 'tutur3u/platform' },
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  ...overrides,
});

export const MARKER_RUN = 9_000_000_000;
export const MARKER_RECORDED_AT = '2026-12-07T10:00:30Z';
const MARKER_STEPS = [
  {
    name: 'Deploy migrations to production',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-07T10:00:00Z',
    completed_at: '2026-12-07T10:00:20Z',
  },
  {
    name: 'Record successful production migration marker',
    status: 'completed',
    conclusion: 'success',
    started_at: '2026-12-07T10:00:20Z',
    completed_at: '2026-12-07T10:00:40Z',
  },
];

/**
 * The deployment the recorder creates for a production migration marker, and
 * the supabase-production.yaml run it names.
 * @param markers array of { sha, payload, statuses, deployment, runInfo,
 *   steps } newest first; the optional fields override the genuine shape.
 */
const BOT = { login: 'github-actions[bot]', id: 41898282, type: 'Bot' };
export function markerDeployment(item, index) {
  return {
    id: 100 + index,
    sha: item.sha,
    ref: item.sha,
    environment: 'supabase-production',
    creator: BOT,
    created_at: MARKER_RECORDED_AT,
    payload: item.payload ?? {
      markerKind: 'deployment',
      refName: 'production',
      ref: 'refs/heads/production',
      workflowName: 'supabase-production.yaml',
      sha: item.sha,
      runId: String(MARKER_RUN + index),
      runAttempt: '1',
    },
    ...item.deployment,
  };
}

/**
 * @param markers see markerDeployment.
 */
export const markerStatus = (index, extra = {}) => ({
  state: 'success',
  creator: BOT,
  environment: 'supabase-production',
  log_url: `https://github.com/tutur3u/platform/actions/runs/${MARKER_RUN + index}`,
  created_at: MARKER_RECORDED_AT,
  ...extra,
});

export function github({ markers = [] } = {}) {
  const requests = [];
  const readJson = async (url) => {
    requests.push(url);
    const attempt = /actions\/runs\/(\d+)\/attempts\/1\/jobs/u.exec(url);
    if (attempt && Number(attempt[1]) >= MARKER_RUN) {
      const item = markers[Number(attempt[1]) - MARKER_RUN];
      return {
        total_count: 1,
        jobs: [
          {
            name: 'Migrate production database',
            run_id: Number(attempt[1]),
            run_attempt: 1,
            steps: item.steps ?? MARKER_STEPS,
            ...item.job,
          },
        ],
        ...item.jobsListing,
      };
    }
    const marked = /actions\/runs\/(\d+)$/u.exec(url);
    if (marked)
      return {
        id: Number(marked[1]),
        path: '.github/workflows/supabase-production.yaml',
        event: 'workflow_run',
        head_branch: 'main',
        repository: { full_name: 'tutur3u/platform' },
        head_repository: { full_name: 'tutur3u/platform' },
        ...markers[Number(marked[1]) - MARKER_RUN].runInfo,
      };
    if (
      url === `${API}/deployments?environment=supabase-production&per_page=100`
    )
      return markers.map(markerDeployment);
    const statuses = /deployments\/(\d+)\/statuses$/u.exec(url);
    if (statuses)
      return (
        markers[Number(statuses[1]) - 100].statuses ?? [
          markerStatus(Number(statuses[1]) - 100),
        ]
      );
    throw new Error(`unexpected ${url}`);
  };
  return { readJson, requests };
}

export const entry = (path, extra = {}) => ({
  srcMode: '100644',
  dstMode: '100644',
  status: 'M',
  path,
  ...extra,
});

export const marker = (sha, extra = {}) => ({ sha, ...extra });
// End to end through admission with a real origin remote.
export function admissionFixture() {
  const repo = repository();
  const origin = join(repo.root, 'origin.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
  repo.git(['remote', 'add', 'origin', origin]);
  const live = repo.commit('live', {
    'apps/database/supabase/migrations/001.sql': 'a',
  });
  const source = repo.commit('code', { 'apps/docs/a.mdx': 'x' });
  repo.git(['push', '-q', 'origin', 'main']);
  const env = {
    SOURCE_SHA: source,
    GITHUB_SHA: source,
    EXPECTED_SOURCE_SHA: source,
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_RUN_ID: '10',
    GITHUB_RUN_ATTEMPT: '1',
    GH_TOKEN: 'disposable-test-token',
    MEET_PRODUCTION: 'true',
  };
  const exec = (bin, args, options) =>
    execFileSync(bin, args, { ...options, cwd: join(repo.root, 'work') });
  const fetcher =
    (extra, sha = source) =>
    async (url) => {
      const payload =
        new URL(url).origin === 'https://meet.tuturuuu.com'
          ? {
              appName: 'meet',
              environment: 'production',
              refName: 'production',
              commitHash: live,
            }
          : /workflows\/(?:security-checks|meet-cloudflare|type-check|turbo-unit-tests|oxc-check)\.yaml\/runs\?head_sha=/u.test(
                url
              )
            ? { workflow_runs: [run(sha, { id: 9 })] }
            : url.includes('/actions/runs/9/attempts/')
              ? { total_count: 1, jobs: [{ name: 'Unit Tests (24)' }] }
              : await extra.readJson(url);
      return { ok: true, text: async () => JSON.stringify(payload) };
    };
  return { repo, env, live, source, exec, fetcher };
}
