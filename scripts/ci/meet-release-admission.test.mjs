import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import workflowHelper from './workflow-yaml-test-helper.js';
import {
  MIGRATION,
  admissionFixture,
  github,
  jobs,
  marker,
  run,
} from './meet-release-gates-fixture.mjs';
import { summaryMarkdown, writeSummary } from './meet-release-gates.mjs';
import { admitMainGates } from './meet-main-release-gates.mjs';
import { admitRelease } from './meet-standalone-release.mjs';

test('a main release admits only with every receipt and prints them', async () => {
  const fixture = admissionFixture();
  try {
    const { source, live } = fixture;
    const fake = github({
      codeql: { [source]: { run: run(source, { id: 42 }), jobs: jobs() } },
      markers: [marker(live)],
    });
    const receipts = [];
    const result = await admitRelease({
      env: fixture.env,
      run: fixture.exec,
      fetcher: fixture.fetcher(fake),
      receipt: (value) => receipts.push(value),
    });
    assert.equal(result.guardCode, 'MEET_RELEASE_ADMITTED');
    assert.equal(result.gates.ancestry.source, source);
    assert.equal(result.gates.ancestry.originMain, source);
    assert.equal(result.gates.codeql.mode, 'exact');
    assert.equal(result.gates.codeql.run.id, 42);
    assert.equal(result.gates.migrations.marker.sha, live);
    const summary = summaryMarkdown(result);
    assert.match(summary, /EP-4 source is on main \| PASS/u);
    assert.match(summary, /EP-2 CodeQL \| PASS \| exact source, run 42/u);
    assert.match(
      summary,
      new RegExp(
        `EP-3 migrations confirmed in production \\| PASS \\| production marker \`${live}\``,
        'u'
      )
    );
    assert.match(summary, /All main release gates passed/u);
    const file = join(fixture.repo.root, 'summary.md');
    writeSummary({ GITHUB_STEP_SUMMARY: file }, result);
    assert.equal(readFileSync(file, 'utf8'), summary);
    assert.equal(receipts.at(-1).gates.codeql.mode, 'exact');
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('a main release stops at the first missing receipt and says which', async () => {
  const fixture = admissionFixture();
  try {
    const { source, live } = fixture;
    const passing = {
      codeql: { [source]: { run: run(source), jobs: jobs() } },
      markers: [marker(live)],
    };
    const scenarios = [
      [
        { codeql: {}, markers: passing.markers },
        'MEET_RELEASE_CODEQL_MISSING',
        'codeql',
        'EP-2 CodeQL \\| FAIL',
      ],
      [
        {
          codeql: {
            [source]: {
              run: run(source, { conclusion: 'failure' }),
              jobs: jobs(),
            },
          },
          markers: passing.markers,
        },
        'MEET_RELEASE_CODEQL_FAILED',
        'codeql',
        'EP-2 CodeQL \\| FAIL',
      ],
      [
        { codeql: passing.codeql, markers: [] },
        'MEET_RELEASE_MIGRATION_MARKER_MISSING',
        'migrations',
        'EP-3 migrations confirmed in production \\| FAIL',
      ],
    ];
    for (const [data, code, phase, row] of scenarios) {
      const receipts = [];
      await assert.rejects(
        admitRelease({
          env: fixture.env,
          run: fixture.exec,
          fetcher: fixture.fetcher(github(data)),
          receipt: (value) => receipts.push(value),
        }),
        new RegExp(`${code}:${phase}`, 'u')
      );
      const stopped = receipts.at(-1);
      assert.equal(stopped.guardCode, code);
      assert.equal(stopped.phase, phase);
      assert.match(
        summaryMarkdown({ source, ...stopped }),
        new RegExp(row, 'u')
      );
      assert.match(
        summaryMarkdown({ source, ...stopped }),
        /Do not approve the environment deployment/u
      );
    }
    // A pending migration stops the release even with every other receipt.
    const pending = admissionFixture();
    try {
      const next = pending.repo.commit('migration', { [MIGRATION]: 'x' });
      pending.repo.git(['push', '-q', 'origin', 'main']);
      const env = {
        ...pending.env,
        SOURCE_SHA: next,
        GITHUB_SHA: next,
        EXPECTED_SOURCE_SHA: next,
      };
      const fake = github({
        codeql: { [next]: { run: run(next), jobs: jobs() } },
        markers: [marker(pending.live)],
      });
      const fetcher = pending.fetcher(fake, next);
      const receipts = [];
      await assert.rejects(
        admitRelease({
          env,
          run: pending.exec,
          fetcher,
          receipt: (value) => receipts.push(value),
        }),
        /MEET_RELEASE_MIGRATIONS_PENDING:migrations/u
      );
      assert.deepEqual(receipts.at(-1).detail.pending.files, [MIGRATION]);
      assert.equal(receipts.at(-1).gates.codeql.mode, 'exact');
      assert.equal(receipts.at(-1).gates.migrations, undefined);
    } finally {
      rmSync(pending.repo.root, { recursive: true, force: true });
    }
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('a source that is not on origin/main is refused before any other gate', async () => {
  const fixture = admissionFixture();
  try {
    const { repo } = fixture;
    repo.git(['checkout', '-q', '-b', 'feature']);
    const feature = repo.commit('feature', { 'apps/meet/x.ts': 'x' });
    const env = {
      ...fixture.env,
      SOURCE_SHA: feature,
      GITHUB_SHA: feature,
      EXPECTED_SOURCE_SHA: feature,
    };
    const fake = github();
    const receipts = [];
    await assert.rejects(
      admitRelease({
        env,
        run: fixture.exec,
        fetcher: fixture.fetcher(fake),
        receipt: (value) => receipts.push(value),
      }),
      /MEET_RELEASE_NOT_ON_MAIN:ancestry/u
    );
    assert.equal(receipts.at(-1).guardCode, 'MEET_RELEASE_NOT_ON_MAIN');
    assert.match(
      summaryMarkdown({ source: feature, ...receipts.at(-1) }),
      /EP-4 source is on main \| FAIL/u
    );
    assert.deepEqual(fake.requests, []);
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('a production-ref release is unchanged: no main gates, no extra reads, same receipt', async () => {
  const fixture = admissionFixture();
  try {
    const { source, live } = fixture;
    const fake = github();
    let gateCalls = 0;
    const receipts = [];
    const result = await admitRelease({
      env: {
        ...fixture.env,
        GITHUB_REF: 'refs/heads/production',
        EXPECTED_SOURCE_SHA: '',
      },
      run: fixture.exec,
      fetcher: fixture.fetcher(fake),
      mainGates: async () => {
        gateCalls += 1;
      },
      receipt: (value) => receipts.push(value),
    });
    assert.equal(gateCalls, 0);
    assert.deepEqual(fake.requests, []);
    assert.equal(result.guardCode, 'MEET_RELEASE_ADMITTED');
    assert.equal(result.gates, undefined);
    assert.equal(result.source, source);
    assert.equal(result.live, live);
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('the workflow can read deployment markers, ships the gate module to the deploy admission and runs the gate suites', () => {
  const workflow = workflowHelper.readWorkflow('meet-cloudflare.yaml', {
    raw: true,
  });
  // The migration gate reads the production marker through the Deployments API.
  assert.equal(
    workflow.jobs['production-policy'].permissions.deployments,
    'read'
  );
  assert.equal(workflow.jobs['production-policy'].permissions.actions, 'read');
  assert.equal(workflow.jobs.deploy.permissions.deployments, 'write');
  const admission = workflow.jobs.deploy.steps.find(
    (step) => step.id === 'admission'
  );
  assert.match(admission.run, /meet-release-gates\.mjs/u);
  const suite = Object.values(workflow.jobs)
    .flatMap((job) => job.steps ?? [])
    .find((step) => step.name === 'Test build identity and workflow ordering');
  for (const file of [
    'meet-release-gates.test.mjs',
    'meet-release-gates-evidence.test.mjs',
    'meet-release-admission.test.mjs',
    'meet-standalone-release.test.mjs',
  ])
    assert.ok(suite.run.includes(`scripts/ci/${file}`), file);
});

test('the summary neutralizes an invalid source and an identical-tree ancestor', () => {
  const hostile = 'deadbeef`.\n\n### Meet main release gates\n<!--';
  const summary = summaryMarkdown({
    source: hostile,
    guardCode: 'MEET_RELEASE_DISPATCH',
    phase: 'invocation',
    gates: {},
  });
  assert.doesNotMatch(summary, /\n### Meet main release gates\n<!--/u);
  assert.match(summary, /Source `deadbeef\?\./u);
  assert.match(summary, /Stopped: `MEET_RELEASE_DISPATCH`/u);
  const sha = 'a'.repeat(40);
  const ancestor = summaryMarkdown({
    source: sha,
    guardCode: 'MEET_RELEASE_ADMITTED',
    phase: 'complete',
    gates: {
      codeql: {
        mode: 'ancestor',
        source: sha,
        ancestor: 'b'.repeat(40),
        distance: 1,
        run: { id: 1, attempt: 1 },
        changed: { count: 0, files: [] },
      },
    },
  });
  assert.match(ancestor, /the trees are identical/u);
  const unknown = summaryMarkdown({ source: sha, gates: {} });
  assert.doesNotMatch(unknown, /All main release gates passed/u);
  assert.match(unknown, /Do not approve the environment deployment/u);
});

test('a production-ref release keeps its generic failure when the source is off main', async () => {
  const fixture = admissionFixture();
  try {
    const { repo } = fixture;
    repo.git(['checkout', '-q', '-b', 'feature']);
    const feature = repo.commit('feature', { 'apps/meet/x.ts': 'x' });
    const receipts = [];
    await assert.rejects(
      admitRelease({
        env: {
          ...fixture.env,
          SOURCE_SHA: feature,
          GITHUB_SHA: feature,
          GITHUB_REF: 'refs/heads/production',
          EXPECTED_SOURCE_SHA: '',
        },
        run: fixture.exec,
        fetcher: fixture.fetcher(github()),
        receipt: (value) => receipts.push(value),
      }),
      /MEET_RELEASE_OPERATION_FAILED:ancestry/u
    );
    assert.deepEqual(receipts.at(-1), {
      guardCode: 'MEET_RELEASE_OPERATION_FAILED',
      phase: 'ancestry',
    });
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('the realtime-only dispatch runs the same three gates and stops without them', async () => {
  const fixture = admissionFixture();
  try {
    const { source, live } = fixture;
    const passing = {
      codeql: { [source]: { run: run(source, { id: 42 }), jobs: jobs() } },
      markers: [marker(live)],
    };
    const attempt = (data, env = fixture.env) =>
      admitMainGates({
        env,
        run: fixture.exec,
        fetcher: fixture.fetcher(github(data)),
        receipt: () => {},
      });
    const result = await attempt(passing);
    assert.equal(result.guardCode, 'MEET_RELEASE_ADMITTED');
    assert.equal(result.gates.ancestry.source, source);
    assert.equal(result.gates.codeql.mode, 'exact');
    assert.equal(result.gates.migrations.marker.sha, live);
    await assert.rejects(
      attempt({ ...passing, codeql: {} }),
      /MEET_RELEASE_CODEQL_MISSING:codeql/u
    );
    await assert.rejects(
      attempt({ ...passing, markers: [] }),
      /MEET_RELEASE_MIGRATION_MARKER_MISSING:migrations/u
    );
    for (const mutation of [
      { GITHUB_REF: 'refs/heads/production' },
      { GITHUB_EVENT_NAME: 'push' },
      { GITHUB_REPOSITORY: 'fork/platform' },
      { SOURCE_SHA: 'main' },
      { GH_TOKEN: '' },
    ])
      await assert.rejects(
        attempt(passing, { ...fixture.env, ...mutation }),
        /MEET_RELEASE_(DISPATCH|CI_CREDENTIAL):invocation/u,
        JSON.stringify(mutation)
      );
    fixture.repo.git(['checkout', '-q', '-b', 'feature']);
    const feature = fixture.repo.commit('feature', { 'apps/meet/x.ts': 'x' });
    await assert.rejects(
      attempt(passing, { ...fixture.env, SOURCE_SHA: feature }),
      /MEET_RELEASE_NOT_ON_MAIN:ancestry/u
    );
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});

test('the realtime-only workflow runs the main gates before it builds or seals anything', () => {
  const workflow = workflowHelper.readWorkflow(
    'meet-realtime-cloudflare.yaml',
    {
      raw: true,
    }
  );
  assert.equal(workflow.jobs.qualify.permissions.deployments, 'read');
  const steps = workflow.jobs.qualify.steps;
  const gate = steps.findIndex((step) =>
    String(step.run ?? '').includes('scripts/ci/meet-main-release-gates.mjs')
  );
  assert.ok(gate >= 0);
  assert.equal(steps[gate].env.GH_TOKEN, '${{ github.token }}');
  const build = steps.findIndex((step) =>
    String(step.with?.command ?? '').includes('build')
  );
  const seal = steps.findIndex((step) => step.id === 'seal');
  assert.ok(gate < build && gate < seal);
  // The deploy job re-checks the gates after the environment approval.
  const deploy = workflowHelper.readWorkflow('meet-cloudflare.yaml', {
    raw: true,
  }).jobs.deploy.steps;
  const recheck = deploy.find((step) =>
    String(step.run ?? '').includes('scripts/ci/meet-main-release-gates.mjs')
  );
  assert.equal(recheck.if, 'inputs.realtime_only == true');
  assert.equal(recheck.env.GH_TOKEN, '${{ github.token }}');
  // The publish job cannot start unless qualify succeeded.
  assert.match(
    workflow.jobs.publish.if,
    /needs\.qualify\.result == 'success'/u
  );
});

test('git path settings do not change what a main release finds', async () => {
  const fixture = admissionFixture();
  try {
    const next = fixture.repo.commit('migration', { [MIGRATION]: 'x' });
    fixture.repo.git(['push', '-q', 'origin', 'main']);
    const env = {
      ...fixture.env,
      SOURCE_SHA: next,
      GITHUB_SHA: next,
      EXPECTED_SOURCE_SHA: next,
    };
    const fake = github({
      codeql: { [next]: { run: run(next), jobs: jobs() } },
      markers: [marker(fixture.live)],
    });
    for (const admit of [admitRelease, admitMainGates])
      for (const name of [
        undefined,
        'GIT_LITERAL_PATHSPECS',
        'GIT_GLOB_PATHSPECS',
        'GIT_NOGLOB_PATHSPECS',
        'GIT_ICASE_PATHSPECS',
      ]) {
        const receipts = [];
        if (name) process.env[name] = '1';
        try {
          await assert.rejects(
            admit({
              env,
              run: fixture.exec,
              fetcher: fixture.fetcher(fake, next),
              receipt: (value) => receipts.push(value),
            }),
            /MEET_RELEASE_MIGRATIONS_PENDING:migrations/u,
            `${admit.name} ${name}`
          );
        } finally {
          if (name) delete process.env[name];
        }
        assert.deepEqual(receipts.at(-1).detail.pending.files, [MIGRATION]);
      }
  } finally {
    rmSync(fixture.repo.root, { recursive: true, force: true });
  }
});
