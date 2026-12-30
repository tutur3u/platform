// A small repository and a small GitHub for the tests of the timer. The code
// under test sends real requests; only the answers come from here.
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
import { repository } from './check.mjs';
import {
  APP,
  approvalFile,
  attemptName,
  BOT,
  DELIVERY_FILE,
  HISTORY_FILES,
  HOLD_FILE,
  HOLD_GO,
  periodOf,
  REPOSITORY,
  REQUIRED_WORKFLOWS,
  TARGETS,
  TIMER_FILE,
} from './facts.mjs';
import { fileName, githubClient } from './github.mjs';

export const REPOSITORY_ID = 7;
/** 12:20 in Vietnam, ten minutes into a period. */
export const NOW = Date.parse('2027-01-05T05:20:00Z');
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const SCREEN = `${APP}src/features/finance/Total.tsx`;
export const CHECK = 'scripts/mobile-deployment/rn-timer/check.mjs';
const screen = (text) =>
  `import { Text } from 'react-native';\nimport { gap } from '../../ui/space';\nexport const Total = () => <Text style={{ gap }}>${text}</Text>;\n`;

export const LOCK = (react, other) => `{
  "lockfileVersion": 1,
  "workspaces": {
    "": { "name": "root" },
    "apps/mobile-react-native": { "name": "app", "dependencies": { "react": "*" } },
    "apps/web": { "name": "web", "dependencies": { "next": "*" } },
  },
  "packages": {
    "react": ["react@${react}", "", {}, "x"],
    "next": ["next@${other}", "", {}, "y"],
  }
}
`;

const START = {
  [SCREEN]: screen('One'),
  [`${APP}src/ui/space.ts`]: 'export const gap = 8;\n',
  [`${APP}src/ui/app.tsx`]: 'export const App = () => null;\n',
  [`${APP}src/logic/auth/signIn.ts`]: 'export const signIn = () => {};\n',
  [`${APP}src/logic/finance/sum.ts`]: 'export const sum = 1;\n',
  [`${APP}README.md`]: 'The app\n',
  [CHECK]: 'export {};\n',
  'apps/web/page.tsx': 'export default null;\n',
  'bun.lock': LOCK('19.0.0', '16.0.0'),
};

/** A repository whose origin is itself, so a fetch works without a network. */
export function createRepository() {
  const root = mkdtempSync(join(tmpdir(), 'rn-timer-test-'));
  const run = (...args) =>
    execFileSync('git', args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      env: {
        PATH: process.env.PATH,
        HOME: root,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
    }).trim();
  run('init', '-q', '-b', 'main');
  run('remote', 'add', 'origin', '.');
  const put = (path, content) => {
    const file = join(root, path);
    rmSync(file, { recursive: true, force: true });
    if (content === null) return;
    mkdirSync(dirname(file), { recursive: true });
    if (typeof content.link === 'string') symlinkSync(content.link, file);
    else writeFileSync(file, content);
  };
  const world = {
    root,
    run,
    git: repository(root),
    /** Commits files; null deletes one. Main on the server follows. */
    commit(files, { publish = true } = {}) {
      for (const [path, content] of Object.entries(files)) put(path, content);
      run('add', '-A');
      run('commit', '-q', '--allow-empty', '-m', 'change');
      if (publish) world.publish();
      return run('rev-parse', 'HEAD');
    },
    publish: () => run('update-ref', 'refs/remotes/origin/main', 'HEAD'),
    approval(commit, platform = 'android', changes = {}) {
      const values = {
        commit,
        tree: run('rev-parse', `${commit}^{tree}`),
        platform,
        date: '2027-01-04',
        ...changes,
      };
      return Object.entries(values)
        .map(([name, value]) => `${name} ${value}\n`)
        .join('');
    },
    /** Approves a commit the way its own pull request does. */
    approve(commit, platform = 'android') {
      return world.commit({
        [approvalFile(platform)]: world.approval(commit, platform),
      });
    },
    screen: (text) => world.commit({ [SCREEN]: screen(text) }),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
  world.start = world.commit(START);
  return world;
}

const seconds = (time) => new Date(time).toISOString().replace('.000Z', 'Z');

/** GitHub as the timer sees it. Tests change its plain fields. */
export function createGithub() {
  const state = {
    now: NOW,
    checks: [{ context: 'Queue verdict: Test', integration_id: 15368 }],
    /** `<commit>:<workflow or check>` that failed; null means it is missing. */
    results: {},
    app: 15368,
    pulls: {},
    runs: [],
    jobs: {},
    artifacts: [],
    files: {},
    tags: [],
    workflow: { state: 'active', path: DELIVERY_FILE },
    dispatches: [],
    dispatchStatus: 204,
    broken: null,
    onDispatch: null,
  };
  let next = 1000;
  const result = (commit, name) => {
    const found = state.results[`${commit}:${name}`];
    return found === undefined ? 'success' : found;
  };
  const list = (key, items) => ({ total_count: items.length, [key]: items });
  const answer = (path, query) => {
    let match;
    if (path === 'rules/branches/main')
      return [
        {
          type: 'required_status_checks',
          parameters: { required_status_checks: state.checks },
        },
      ];
    if ((match = /^commits\/(\w+)\/check-runs$/u.exec(path))) {
      const name = query.get('check_name');
      const conclusion = result(match[1], name);
      const check = { name, head_sha: match[1], app: { id: state.app } };
      return list('check_runs', [
        { ...check, status: 'completed', conclusion: 'skipped' },
        ...(conclusion ? [{ ...check, status: 'completed', conclusion }] : []),
      ]);
    }
    if ((match = /^commits\/(\w+)\/pulls$/u.exec(path)))
      return (
        state.pulls[match[1]] ?? [
          {
            merged_at: seconds(NOW),
            merge_commit_sha: match[1],
            base: { ref: 'main' },
          },
        ]
      );
    if ((match = /^actions\/workflows\/([\w.-]+)\/runs$/u.exec(path))) {
      const file = match[1];
      if (REQUIRED_WORKFLOWS.includes(file)) {
        const head_sha = query.get('head_sha');
        const conclusion = result(head_sha, file);
        return list(
          'workflow_runs',
          conclusion
            ? [
                {
                  head_sha,
                  head_branch: 'main',
                  event: 'push',
                  run_number: 1,
                  status: 'completed',
                  conclusion,
                },
              ]
            : []
        );
      }
      const since = query.get('created')?.slice(2);
      return list(
        'workflow_runs',
        state.runs
          .filter(
            (run) =>
              fileName(run.path) === file &&
              (!query.get('status') || run.status === query.get('status')) &&
              (!query.get('event') || run.event === query.get('event')) &&
              (!since || Date.parse(run.created_at) >= Date.parse(since))
          )
          .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      );
    }
    if (path === `actions/workflows/${fileName(DELIVERY_FILE)}`)
      return state.workflow;
    if ((match = /^actions\/runs\/(\d+)\/jobs$/u.exec(path)))
      return list(
        'jobs',
        (state.jobs[match[1]] ?? []).filter(
          ({ run_attempt: attempt = 1 }, _, all) =>
            query.get('filter') === 'all' ||
            attempt ===
              Math.max(...all.map(({ run_attempt: other = 1 }) => other))
        )
      );
    if ((match = /^actions\/runs\/(\d+)$/u.exec(path)))
      return state.runs.find((run) => run.id === Number(match[1]));
    if (path === 'actions/artifacts')
      return list(
        'artifacts',
        state.artifacts.filter(({ name }) => name === query.get('name'))
      );
    if ((match = /^git\/matching-refs\/tags\/(.+)$/u.exec(path)))
      return state.tags
        .filter(({ name }) => name.startsWith(match[1]))
        .map(({ name, sha, type = 'commit' }) => ({
          ref: `refs/tags/${name}`,
          object: { type, sha },
        }));
    return undefined;
  };
  const fetch = async (url, { method, body }) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.slice(`/repos/${REPOSITORY}/`.length);
    if (state.broken?.test(path)) return { status: 502 };
    if (method === 'POST') {
      const file = path.split('/')[2];
      const { ref, inputs } = JSON.parse(body);
      state.dispatches.push({ file, ref, inputs });
      if (state.dispatchStatus < 300) state.onDispatch?.(file, inputs);
      return { status: state.dispatchStatus };
    }
    const found = answer(path, searchParams);
    return found === undefined
      ? { status: 404 }
      : { status: 200, json: async () => structuredClone(found) };
  };
  const client = githubClient({ token: 'test', fetch });
  client.readArtifact = (run, name) => {
    const file = state.files[`${run}/${name}`];
    if (!file) throw new Error('Unreadable record');
    return file;
  };
  const addRun = (values) => {
    const run = {
      id: next++,
      event: 'workflow_dispatch',
      head_branch: 'main',
      status: 'completed',
      conclusion: 'success',
      run_attempt: 1,
      created_at: seconds(state.now),
      repository: { id: REPOSITORY_ID },
      head_repository: { id: REPOSITORY_ID },
      ...values,
    };
    state.runs.push(run);
    return run;
  };
  return Object.assign(state, {
    client,
    addRun,
    /** A delivery run. `step` is the conclusion of its upload step. */
    addDelivery({
      platform = 'android',
      source,
      at = state.now,
      step = 'success',
      by = 'vhpx',
      file = HISTORY_FILES[0],
      receipt = 'uploaded',
      ...values
    }) {
      const run = addRun({
        path: file,
        display_title: `Mobile (${TARGETS[platform].mode})`,
        created_at: seconds(at),
        actor: { login: by },
        triggering_actor: { login: by },
        ...values,
      });
      const { job: name, upload } = TARGETS[platform];
      state.jobs[run.id] = step
        ? [
            {
              name,
              run_attempt: 1,
              conclusion: step === 'success' ? 'success' : 'failure',
              steps: [
                { name: upload, conclusion: step, started_at: seconds(at) },
              ],
            },
          ]
        : [{ name, conclusion: 'skipped', steps: [] }];
      state.files[`${run.id}/rn-receipt-${platform}-1`] = {
        platform,
        source,
        run: `${run.id}/1`,
        result: receipt,
      };
      return run;
    },
    /** A run of the timer with its stored record. */
    addTimer({ platform = 'android', source, at = state.now, ...values }) {
      const run = addRun({
        path: TIMER_FILE,
        event: 'schedule',
        status: 'in_progress',
        conclusion: null,
        created_at: seconds(at),
        ...values,
      });
      state.artifacts.push({
        name: attemptName(platform),
        created_at: seconds(at),
        workflow_run: {
          id: run.id,
          head_branch: 'main',
          repository_id: REPOSITORY_ID,
          head_repository_id: REPOSITORY_ID,
        },
      });
      state.files[`${run.id}/${attemptName(platform)}`] = {
        platform,
        source,
        period: periodOf(at).name,
        run: run.id,
      };
      return run;
    },
    addGo(title, values = {}) {
      return addRun({
        path: HOLD_FILE,
        display_title: title,
        actor: { login: BOT },
        triggering_actor: { login: BOT },
        ...values,
      });
    },
  });
}

/** A repository, a GitHub, an approved start and a newer harmless commit. */
export function createWorld(t, platforms = ['android', 'ios']) {
  const repo = createRepository();
  t.after(repo.remove);
  const github = createGithub();
  for (const platform of platforms) repo.approve(repo.start, platform);
  const candidate = repo.screen('Two');
  // Both workflows ran before, and each platform has one earlier upload.
  const old = NOW - 240 * HOUR;
  for (const platform of ['android', 'ios'])
    github.addDelivery({
      platform,
      source: repo.start,
      at: old,
      file: HISTORY_FILES[1],
    });
  github.addDelivery({ step: null, at: old });
  github.addRun({
    path: TIMER_FILE,
    event: 'schedule',
    created_at: seconds(old),
    conclusion: 'skipped',
  });
  const context = (values = {}) => ({
    git: repo.git,
    github: github.client,
    platform: 'android',
    hold: HOLD_GO,
    control: repo.run('rev-parse', 'HEAD'),
    now: github.now,
    repositoryId: REPOSITORY_ID,
    runId: 500,
    asked: github.now,
    pause: async (ms) => {
      github.now += ms;
    },
    clock: () => github.now,
    log: () => {},
    ...values,
  });
  return { repo, github, candidate, context };
}
