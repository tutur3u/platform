import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import {
  fileOf,
  greenFixture,
  inputsFixture,
  registerFixture,
} from './green-fixture.mjs';
import { admit, checkMain } from './ci-main.mjs';
import {
  checks,
  fixedSource,
  greenSource,
  execution,
  sameReleaseInputs,
  scriptInputs,
  workflowInputs,
} from './ci-green.mjs';

const tip = 'a'.repeat(40),
  base = 'b'.repeat(40),
  side = 'c'.repeat(40);

const fixture = (change) => greenFixture(tip, base, side, change);

test('clock pins the newest verified first parent and checks publication history', async () => {
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_SHA: tip,
    GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'workflow_dispatch',
    GITHUB_RUN_ID: '44',
    CANARY_OWNER_RECEIVER: 'true',
    CANARY_FEED_REPLACE: 'true',
    CANARY_OWNER_ENABLED: 'true',
    CANARY_CLOCK: 'true',
    CANARY_CLOCK_ENABLED: 'true',
    CANARY_EXPECTED_SHA: tip,
    CANARY_PUBLIC_VERSION: '',
  };
  const job = {
    run_id: 43,
    head_sha: tip,
    run_attempt: 1,
    status: 'completed',
    conclusion: 'success',
  };
  const marker = { name: 'Record Canary source ' + tip, conclusion: 'success' };
  const history = ({
    pending,
    noGreen,
    published,
    markers = [marker],
    current = tip,
    registerConclusion = 'success',
    exact = false,
  } = {}) => {
    const checksAtTip = fixture((run) => {
      if ((pending && run.id === 1) || (noGreen && run.head_sha === base))
        Object.assign(run, { status: 'queued', conclusion: null });
    });
    return async (path) => {
      const register = registerFixture(
        path,
        pending || exact ? base : tip,
        Date.now(),
        registerConclusion
      );
      if (register) return register;
      if (path === 'branches/main')
        return { name: 'main', protected: true, commit: { sha: current } };
      if (path.startsWith('actions/workflows/desktop-nightly-release.yaml/')) {
        const runs = [{ id: 44 }];
        if (published) runs.push({ ...job, id: 43, head_branch: 'main' });
        return { workflow_runs: runs, total_count: runs.length };
      }
      if (
        /^actions\/runs\/43\/(attempts\/1\/jobs\?|jobs\?filter=latest&)per_page=100$/.test(
          path
        )
      )
        return {
          total_count: 2,
          jobs: [
            {
              ...job,
              name: 'canary-sign',
              steps: [
                ...markers,
                {
                  name: 'Verify the signed ZIP and encrypt for one device',
                  conclusion: 'success',
                },
              ],
            },
            {
              ...job,
              name: 'canary-approval',
              steps: [
                {
                  name: 'Revalidate the offer and replace only the private feed snapshot',
                  conclusion: 'success',
                },
              ],
            },
          ],
        };
      if (path.startsWith('compare/')) {
        const [from, to] = path.slice(8).split('...');
        assert.ok([tip, base].includes(from));
        assert.ok([tip, current].includes(to));
        return {
          status: 'ahead',
          behind_by: 0,
          merge_base_commit: { sha: from },
          files: [{ filename: 'apps/docs/page.mdx' }],
        };
      }
      if (path.startsWith('actions/workflows/'))
        assert.equal(path.includes('&head_sha='), exact);
      return checksAtTip(path);
    };
  };
  assert.deepEqual(
    await admit(env, history({ registerConclusion: 'failure' })),
    {
      build: false,
      decision: 'security-hold',
    }
  );
  assert.deepEqual(await admit(env, history({ pending: true })), {
    source: base,
    build: true,
    decision: 'selected',
  });
  assert.deepEqual(
    await admit(
      env,
      history({
        pending: true,
        published: true,
        markers: [{ ...marker, name: 'Record Canary source ' + base }],
      })
    ),
    {
      source: base,
      build: false,
      decision: 'unchanged',
    }
  );
  assert.deepEqual(
    await admit(env, history({ pending: true, noGreen: true })),
    {
      build: false,
      decision: 'pending',
    }
  );
  assert.deepEqual(await admit(env, history({ published: true })), {
    source: tip,
    build: false,
    decision: 'unchanged',
  });
  assert.deepEqual(await admit(env, history()), {
    source: tip,
    build: true,
    decision: 'selected',
  });
  // With the offer off the clock still builds the newest green commit, and an
  // app that was signed already is not built again.
  const buildOnly = { ...env, CANARY_OWNER_ENABLED: 'false' };
  for (const [state, source, decision] of [
    [{ pending: true }, base, 'selected'],
    [{}, tip, 'selected'],
    [{ published: true }, tip, 'unchanged'],
  ])
    assert.deepEqual(await admit(buildOnly, history(state)), {
      source,
      build: decision === 'selected',
      decision,
    });
  for (const markers of [[], [marker, marker]])
    await assert.rejects(
      admit(env, history({ published: true, markers })),
      /Reconcile clock publication source/
    );
  await assert.rejects(
    admit({ ...env, CANARY_CLOCK: 'false' }, assert.fail),
    /configured clock/
  );
  const manual = {
    ...env,
    CANARY_CLOCK: 'false',
    CANARY_CLOCK_ENABLED: 'false',
    CANARY_FIXED_SOURCE: base,
  };
  // A chosen commit, also when the newest one is green.
  for (const state of [{}, { pending: true }, { current: side }])
    assert.deepEqual(await admit(manual, history({ ...state, exact: true })), {
      source: base,
      build: true,
      decision: 'selected',
    });
  assert.deepEqual(
    await admit(manual, history({ registerConclusion: 'failure' })),
    { build: false, decision: 'security-hold' }
  );
  await assert.rejects(
    admit(manual, history({ noGreen: true, exact: true })),
    /No verified main/u
  );
  for (const change of [
    { CANARY_CLOCK: 'true', CANARY_CLOCK_ENABLED: 'true' },
    { GITHUB_EVENT_NAME: 'schedule', CANARY_SCHEDULE_ENABLED: 'true' },
    { CANARY_OWNER_RECEIVER: 'false', CANARY_OWNER_ENABLED: 'false' },
    { CANARY_FIXED_SOURCE: base.slice(1) },
    { CANARY_FIXED_SOURCE: 'main' },
  ])
    await assert.rejects(
      admit({ ...manual, ...change }, assert.fail),
      /full source commit/u
    );
  const selected = await admit(env, history({ pending: true, current: side }));
  assert.equal(selected.source, base);
  for (const [index, job] of [
    'canary-build',
    'canary-sign',
    'canary-approval',
  ].entries()) {
    const current = String(index + 1).repeat(40);
    const read = history({ current });
    for (const sha of [tip, selected.source]) {
      const stage = {
        ...env,
        GITHUB_JOB: job,
        GITHUB_SHA: sha,
        CANARY_SOURCE: selected.source,
      };
      await checkMain(stage, read);
      for (const change of [
        { status: 'diverged' },
        { status: 'identical' },
        { behind_by: 1 },
        { merge_base_commit: { sha: side } },
      ]) {
        await assert.rejects(
          checkMain(stage, async (path) => {
            const response = await read(path);
            return path.startsWith('compare/')
              ? { ...response, ...change }
              : response;
          }),
          /outside protected main history/
        );
      }
    }
  }
});

test('select the newest complete main push, ignoring green side branches', async () => {
  assert.equal(await greenSource(fixture(), tip), tip);
  for (const file of checks.keys()) {
    const read = fixture((run) => {
      if (run.head_sha === tip && run.path.endsWith(file))
        run.status = 'in_progress';
    });
    assert.equal(await greenSource(read, tip), base);
    await assert.rejects(greenSource(read, tip, true));
  }
});
test('a chosen commit has to be one that main itself stood at, with green checks', async () => {
  const pending = fixture((run) => {
    if (run.head_sha === tip) run.status = 'in_progress';
  });
  assert.equal(await fixedSource(pending, base, tip), base);
  assert.equal(await fixedSource(fixture(), tip, tip), tip);
  await assert.rejects(fixedSource(pending, tip, tip), /No verified main/u);
  // Its checks are green too, but it came from a merged branch.
  await assert.rejects(fixedSource(fixture(), side, tip), /main itself/u);
  await assert.rejects(fixedSource(fixture(), 'd'.repeat(40), tip), /itself/u);
  const red = fixture((run) => {
    if (run.head_sha === base) run.conclusion = 'failure';
  });
  await assert.rejects(fixedSource(red, base, tip), /No verified main/u);
});
test('a missing, skipped, stale or foreign job cannot qualify', async () => {
  for (const change of [
    (list) => list.pop(),
    (list) => (list[0].conclusion = 'skipped'),
    (list) => list[0].run_attempt++,
    (list) => (list[0].head_sha = side),
  ]) {
    await assert.rejects(
      greenSource(
        fixture((_, list) => change(list)),
        tip
      )
    );
  }
  await assert.rejects(
    greenSource(
      fixture((run) => (run.head_repository = { full_name: 'fork/repo' })),
      tip
    )
  );
});

test('green wrappers cannot conceal skipped execution', async () => {
  for (const step of [...execution.values()].flat()) {
    const read = fixture((_, jobs) => {
      for (const job of jobs)
        for (const item of job.steps)
          if (item.name === step) item.conclusion = 'skipped';
    });
    await assert.rejects(greenSource(read, tip, true));
  }
});
const compare = (changes, comparison, reader = (read) => read) => {
  const inputs = inputsFixture({ [tip]: changes });
  return sameReleaseInputs(
    reader(async (path) =>
      path.startsWith('compare/')
        ? {
            status: 'ahead',
            behind_by: 0,
            merge_base_commit: { sha: base },
            // GitHub cuts this list off; it must not decide anything.
            files: Array(300).fill({ filename: 'docs/other' }),
            ...comparison,
          }
        : inputs(path)
    ),
    base,
    tip
  );
};

test('an older candidate cannot inherit newer release code', async () => {
  for (const path of [
    ...[...workflowInputs, ...scriptInputs].map(fileOf),
    'apps/desktop/app/src/main/private-update/owner.ts',
  ]) {
    await assert.rejects(
      compare({ [path]: 'second' }),
      /Changed since the last checked commit: /,
      path
    );
    await assert.rejects(
      compare({ [path]: null, 'docs/moved': 'first' }),
      /Missing release input: |Changed since the last checked commit: /,
      path
    );
  }
  for (const path of [
    '.github/actions/setup-bun-with-retry/added.sh',
    'apps/desktop/app/src/main/private-update/added.ts',
    'scripts/desktop-nightly/added.mjs',
  ])
    await assert.rejects(
      compare({ [path]: 'first' }),
      /Changed since the last checked commit: /,
      path
    );
});

test('unrelated changes keep an older candidate, however many there are', async () => {
  await compare({
    '.github/actions/other/action.yml': 'second',
    '.github/workflows/added.yaml': 'first',
    '.github/workflows/other.yaml': null,
    'apps/web/page.ts': 'second',
    'scripts/ci/other.mjs': 'second',
    'scripts/desktop-other/run.mjs': 'second',
  });
});

test('an unreadable or diverged comparison stops the candidate', async () => {
  for (const comparison of [
    { status: 'diverged' },
    { behind_by: 1 },
    { merge_base_commit: { sha: side } },
  ])
    await assert.rejects(compare({}, comparison));
  for (const broken of [
    { truncated: true },
    { truncated: undefined },
    { tree: undefined },
  ])
    await assert.rejects(
      compare({}, {}, (read) => async (path) => ({
        ...(await read(path)),
        ...(path.startsWith('git/trees/') && broken),
      })),
      /Incomplete release inputs/
    );
});

test('an input without a valid kind is refused', async () => {
  for (const wrong of [
    { mode: undefined },
    { mode: '120000' },
    { mode: '160000', type: 'commit' },
    { type: 'tag' },
    { sha: 'short' },
  ])
    await assert.rejects(
      compare({}, {}, (read) => async (path) => {
        const result = await read(path);
        if (!path.startsWith('git/trees/')) return result;
        return {
          ...result,
          tree: result.tree.map((item) =>
            item.path === 'safe-fs.js' ? { ...item, ...wrong } : item
          ),
        };
      }),
      /Invalid release input: scripts\/safe-fs\.js/
    );
});

test('a file and a directory cannot exchange kinds even when both revisions agree', async () => {
  for (const [name, replacement] of [
    ['safe-fs.js', { mode: '040000', type: 'tree' }],
    ['desktop-canary', { mode: '100644', type: 'blob' }],
  ]) {
    await assert.rejects(
      compare({}, {}, (read) => async (path) => {
        const response = await read(path);
        if (!response.tree) return response;
        return {
          ...response,
          tree: response.tree.map((item) =>
            item.path === name ? { ...item, ...replacement } : item
          ),
        };
      }),
      /Unexpected release input type/u
    );
  }
});

const root = resolve(import.meta.dirname, '../..');
const listed = (inputs, path) =>
  [...inputs].some(
    ([input, type]) =>
      path === input || (type === 'tree' && path.startsWith(input + '/'))
  );
const content = (file) => readFileSync(join(root, file), 'utf8');
const actionsNamed = (file) =>
  [...content(file).matchAll(/\buses:\s*['"]?\.\/([\w./-]+)/gu)].map(
    ([, path]) => path
  );
/** Repository paths that a file names, in any way of writing them. */
const named = (file, folder) =>
  [...content(file).matchAll(/[\w./-]+/gu)]
    .map(([word]) => word.replace(/^\.\//u, '').replace(/[./]+$/u, ''))
    .filter((word) => word.startsWith(folder + '/'));

test('the list holds every path that the release and its checks name', () => {
  const actionFile = (path) => {
    const files = ['action.yml', 'action.yaml']
      .map((name) => join(path, name))
      .filter((file) => existsSync(join(root, file)));
    assert.equal(files.length, 1, path);
    return files[0];
  };
  const files = [...workflowInputs.keys()].flatMap((path) => {
    if (path.startsWith('.github/workflows/')) return [path];
    return path.startsWith('.github/actions/') ? [actionFile(path)] : [];
  });
  for (const file of checks.keys())
    assert.ok(workflowInputs.has('.github/workflows/' + file), file);
  const used = new Set();
  const pending = new Set(files);
  for (const file of pending) {
    for (const path of named(file, '.github').filter((path) =>
      existsSync(join(root, path))
    )) {
      // A whole folder is only ever listed there, not used.
      if (path === '.github/workflows') continue;
      assert.ok(listed(workflowInputs, path), file + ' names ' + path);
      if (path !== file) used.add(path);
    }
    for (const action of actionsNamed(file))
      if (action.startsWith('.github/actions/'))
        pending.add(actionFile(action));
  }
  // Nothing may stay on the list without a use.
  for (const [input, type] of workflowInputs)
    assert.ok(
      [...used].some((path) => listed([[input, type]], path)) ||
        checks.has(input.replace('.github/workflows/', '')) ||
        input === '.github/workflows/desktop-nightly-release.yaml',
      'Unused input: ' + input
    );
  assert.ok(
    pending.has(
      '.github/actions/setup-turbo-fallback-cache/snapshot/action.yml'
    )
  );
  const release = new Set(['.github/workflows/desktop-nightly-release.yaml']);
  let scripts = 0;
  for (const file of release) {
    for (const action of actionsNamed(file))
      if (action.startsWith('.github/actions/'))
        release.add(actionFile(action));
    for (const path of named(file, 'scripts')) {
      scripts++;
      assert.ok(existsSync(join(root, path)), file + ' names missing ' + path);
      assert.ok(listed(scriptInputs, path), file + ' runs ' + path);
    }
  }
  assert.ok(scripts > 20, 'Expected to read the release scripts');
});

test('the list holds every script that the release scripts import', () => {
  // The selected source brings its own app, and the App Store and vault builds
  // are not Canaries.
  const allowed = (file, path) =>
    (/^scripts\/desktop-(?:canary|nightly)\//u.test(file) &&
      path.startsWith('apps/desktop/app/')) ||
    (file === 'scripts/desktop-deployment/vault-bundle.mjs' &&
      path === 'packages/utils/src/desktop-signing-profiles.ts');
  const files = [...scriptInputs].flatMap(([path, type]) =>
    type === 'tree'
      ? readdirSync(join(root, path), { recursive: true }).map((file) =>
          join(path, file)
        )
      : [path]
  );
  let imports = 0;
  const missing = [];
  for (const file of files) {
    // Tests release nothing, and a template becomes part of the app.
    if (
      !/\.[cm]?js$/u.test(file) ||
      /\.test\.[cm]?js$|\/template\//u.test(file)
    )
      continue;
    const text = readFileSync(join(root, file), 'utf8');
    for (const [, used] of text.matchAll(
      /(?:from|import|require)\s*\(?\s*['"](\.[^'"]+)['"]/gu
    )) {
      const target = join(dirname(file), used);
      // require() may leave the ending out.
      const path = existsSync(join(root, target)) ? target : target + '.js';
      imports++;
      if (!listed(scriptInputs, path) && !allowed(file, path))
        missing.push(file + ' uses ' + path);
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(imports > 50, 'Expected to read the imports');
});

test('clock defers only for valid pending evidence without a green ancestor', async () => {
  const read = fixture((run) => {
    if (run.id === 1 || run.head_sha === base)
      Object.assign(run, { status: 'queued', conclusion: null });
  });
  assert.equal(await greenSource(read, tip, false, true), null);
  assert.equal(await greenSource(fixture(), tip, false, true), tip);
  for (const change of [
    { conclusion: 'failure' },
    { status: 'queued' },
    { run_attempt: 0 },
  ]) {
    await assert.rejects(
      greenSource(
        fixture((run) => {
          if (run.id === 1 || run.head_sha === base)
            Object.assign(run, { status: 'in_progress', conclusion: null });
          if (run.id === 4) Object.assign(run, change);
        }),
        tip,
        false,
        true
      )
    );
  }
});
