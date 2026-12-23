import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import {
  GENERATED,
  MARKER_RUN,
  MIGRATION,
  entry,
  github,
  jobs,
  marker,
  repository,
  run,
} from './meet-release-gates-fixture.mjs';
import {
  MAX_CODEQL_ANCESTOR_DISTANCE,
  NON_EXECUTABLE_FILES,
  admitCodeql,
  admitMigrations,
  isNonExecutableChange,
  parseRawDiff,
  productionMigrationMarker,
} from './meet-release-gates.mjs';

test('the allowlist admits generated route JSON and prose only', () => {
  for (const path of [
    ...NON_EXECUTABLE_FILES,
    'apps/docs/build/devops/meet-standalone-release.mdx',
    'apps/docs/platform/features/a.md',
    'docs-internal/build/devops/x.mdx',
    'README.md',
  ])
    assert.equal(isNonExecutableChange(entry(path)), true, path);
  for (const path of [
    'package.json',
    'apps/meet/src/server.ts',
    'apps/docs/docs.json',
    'apps/gateway/src/other.generated.json',
    '.github/workflows/meet-cloudflare.yaml',
    'apps/meet/README.md',
    'apps/docs/../meet/src/a.md',
    'apps/docs/a.mdx.ts',
    'apps/docs/.git/config.md',
    'plugins/tuturuuu/skills/x/SKILL.md',
  ])
    assert.equal(isNonExecutableChange(entry(path)), false, path);
  // Adds and deletes of allowlisted files qualify; type changes, symlinks,
  // executables, submodules and renames never do.
  assert.equal(
    isNonExecutableChange(
      entry('README.md', { status: 'A', srcMode: '000000' })
    ),
    true
  );
  assert.equal(
    isNonExecutableChange(
      entry('README.md', { status: 'D', dstMode: '000000' })
    ),
    true
  );
  for (const mutation of [
    { status: 'T' },
    { status: 'R' },
    { dstMode: '120000' },
    { dstMode: '100755' },
    { dstMode: '160000' },
    { srcMode: '120000' },
    { status: 'A' },
  ])
    assert.equal(
      isNonExecutableChange(entry('README.md', mutation)),
      false,
      JSON.stringify(mutation)
    );
});

test('raw diff output is parsed strictly', () => {
  const sha = 'a'.repeat(40);
  const raw = `:100644 100644 ${sha} ${sha} M\0README.md\0:000000 100644 ${'0'.repeat(40)} ${sha} A\0a b.md\0`;
  assert.deepEqual(
    parseRawDiff(raw).map((item) => [item.status, item.path]),
    [
      ['M', 'README.md'],
      ['A', 'a b.md'],
    ]
  );
  assert.deepEqual(parseRawDiff(''), []);
  for (const bad of [
    'README.md',
    `:100644 100644 ${sha} ${sha} M\0README.md`,
    `:100644 100644 ${sha} ${sha} M\0`,
    `:100644 ${sha} ${sha} M\0README.md\0`,
    undefined,
  ])
    assert.throws(() => parseRawDiff(bad), /MEET_RELEASE_DIFF_UNPARSEABLE/);
});

test('EP-2 accepts an executed CodeQL analysis on the exact source', async () => {
  const repo = repository();
  try {
    const base = repo.commit('base', { 'apps/meet/a.ts': 'a' });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'b' });
    const { readJson } = github({
      codeql: {
        [source]: { run: run(source), jobs: jobs() },
        [base]: { run: run(base), jobs: jobs() },
      },
    });
    const receipt = await admitCodeql({
      source,
      runId: '1',
      git: repo.git,
      readJson,
    });
    assert.deepEqual(receipt, {
      mode: 'exact',
      source,
      run: { id: run(source).id, attempt: 1 },
    });
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 stops on a failed or unfinished exact run and never falls back to an ancestor', async () => {
  const repo = repository();
  try {
    const base = repo.commit('base', { 'apps/meet/a.ts': 'a' });
    const source = repo.commit('docs', { 'apps/docs/a.mdx': 'x' });
    for (const [overrides, code] of [
      [{ conclusion: 'failure' }, 'MEET_RELEASE_CODEQL_FAILED'],
      [{ conclusion: 'cancelled' }, 'MEET_RELEASE_CODEQL_FAILED'],
      [
        { status: 'in_progress', conclusion: null },
        'MEET_RELEASE_CODEQL_INCOMPLETE',
      ],
      [
        { status: 'queued', conclusion: null },
        'MEET_RELEASE_CODEQL_INCOMPLETE',
      ],
    ]) {
      const { readJson } = github({
        codeql: {
          [source]: { run: run(source, overrides), jobs: jobs() },
          // A clean ancestor and a docs-only diff would otherwise qualify.
          [base]: { run: run(base), jobs: jobs() },
        },
      });
      await assert.rejects(
        admitCodeql({ source, runId: '1', git: repo.git, readJson }),
        new RegExp(code)
      );
    }
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 does not count a run that skipped its analysis or ran another release', async () => {
  const repo = repository();
  try {
    const source = repo.commit('code', { 'apps/meet/a.ts': 'b' });
    for (const analysis of ['skipped', 'failure', 'cancelled']) {
      const { readJson } = github({
        codeql: { [source]: { run: run(source), jobs: jobs(analysis) } },
      });
      await assert.rejects(
        admitCodeql({ source, runId: '1', git: repo.git, readJson }),
        /MEET_RELEASE_CODEQL_MISSING/
      );
    }
    // No scope job, or a scope job with no analysis job at all, is no scan.
    for (const evidence of [
      { jobs: [] },
      { jobs: [{ name: 'Resolve CodeQL scope', conclusion: 'success' }] },
      { jobs: [{ name: 'Analyze (actions)', conclusion: 'success' }] },
    ]) {
      const unscanned = github({
        codeql: { [source]: { run: run(source), jobs: evidence } },
      });
      await assert.rejects(
        admitCodeql({
          source,
          runId: '1',
          git: repo.git,
          readJson: unscanned.readJson,
        }),
        /MEET_RELEASE_CODEQL_MISSING/,
        JSON.stringify(evidence)
      );
    }
    // The run of this release itself is excluded from the evidence.
    const own = github({
      codeql: { [source]: { run: run(source), jobs: jobs() } },
    });
    await assert.rejects(
      admitCodeql({
        source,
        runId: String(run(source).id),
        git: repo.git,
        readJson: own.readJson,
      }),
      /MEET_RELEASE_CODEQL_MISSING/
    );
    await assert.rejects(
      admitCodeql({
        source,
        runId: '1',
        git: repo.git,
        readJson: async () => ({}),
      }),
      /MEET_RELEASE_CI_RESPONSE/
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 accepts an ancestor analysis when only allowlisted files differ', async () => {
  const repo = repository();
  try {
    repo.commit('root', { 'apps/meet/a.ts': 'a' });
    const ancestor = repo.commit('scanned', { 'apps/meet/a.ts': 'b' });
    repo.commit('docs', { 'apps/docs/guide.mdx': 'x', 'README.md': 'y' });
    const source = repo.commit('routes', { [GENERATED]: '{}\n' });
    const { readJson } = github({
      codeql: { [ancestor]: { run: run(ancestor), jobs: jobs() } },
    });
    const receipt = await admitCodeql({
      source,
      runId: '1',
      git: repo.git,
      readJson,
    });
    assert.equal(receipt.mode, 'ancestor');
    assert.equal(receipt.ancestor, ancestor);
    assert.equal(receipt.distance, 2);
    assert.deepEqual(receipt.changed, {
      count: 3,
      files: [GENERATED, 'README.md', 'apps/docs/guide.mdx'].sort(),
    });
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 refuses an ancestor analysis when an executable file differs', async () => {
  const repo = repository();
  try {
    repo.commit('root', { 'apps/meet/a.ts': 'a' });
    const ancestor = repo.commit('scanned', { 'apps/meet/a.ts': 'b' });
    repo.commit('docs', { 'README.md': 'y' });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'c' });
    const { readJson } = github({
      codeql: { [ancestor]: { run: run(ancestor), jobs: jobs() } },
    });
    await assert.rejects(
      admitCodeql({ source, runId: '1', git: repo.git, readJson }),
      (error) => {
        assert.equal(error.guardCode, 'MEET_RELEASE_CODEQL_MISSING');
        assert.deepEqual(error.detail.executable.files, ['apps/meet/a.ts']);
        return true;
      }
    );
    // Another JSON file, a workflow, a symlinked doc and a mode change are
    // all executable as far as this gate can tell.
    for (const files of [
      { 'package.json': '{}' },
      { '.github/workflows/x.yaml': 'on: push' },
      { 'apps/docs/guide.md': '../../apps/meet/a.ts' },
    ]) {
      const next = repository();
      try {
        next.commit('root', { 'apps/meet/a.ts': 'a' });
        const scanned = next.commit('scanned', { 'apps/meet/b.ts': 'b' });
        const head = next.commit(
          'change',
          files,
          'apps/docs/guide.md' in files ? 'symlink' : undefined
        );
        const { readJson: read } = github({
          codeql: { [scanned]: { run: run(scanned), jobs: jobs() } },
        });
        await assert.rejects(
          admitCodeql({
            source: head,
            runId: '1',
            git: next.git,
            readJson: read,
          }),
          /MEET_RELEASE_CODEQL_MISSING/,
          JSON.stringify(files)
        );
      } finally {
        rmSync(next.root, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-2 ancestor evidence needs its own executed green run, a nearby commit and a real ancestor', async () => {
  const repo = repository();
  try {
    const stale = repo.commit('root', { 'apps/meet/a.ts': 'a' });
    const skipped = repo.commit('skipped', { 'README.md': '1' });
    const failed = repo.commit('failed', { 'README.md': '2' });
    const source = repo.commit('docs', { 'README.md': '3' });
    const sideRepo = repository();
    const outside = sideRepo.commit('outside', { 'apps/meet/a.ts': 'z' });
    rmSync(sideRepo.root, { recursive: true, force: true });
    const codeql = {
      [skipped]: { run: run(skipped), jobs: jobs('skipped') },
      [failed]: { run: run(failed), jobs: jobs() },
      [stale]: { run: run(stale), jobs: jobs() },
      [outside]: { run: run(outside), jobs: jobs() },
    };
    // The newest rerun of the nearest ancestor failed, so its success is void.
    const reader = github({ codeql });
    const readJson = async (url) => {
      if (url.includes(`head_sha=${failed}`))
        return {
          workflow_runs: [
            run(failed, { conclusion: 'failure', run_number: 6 }),
          ],
        };
      return reader.readJson(url);
    };
    // skipped analysis and failed rerun are passed over; stale is third
    // nearest and valid.
    const receipt = await admitCodeql({
      source,
      runId: '1',
      git: repo.git,
      readJson,
    });
    assert.equal(receipt.ancestor, stale);
    assert.equal(receipt.distance, 3);
    await assert.rejects(
      admitCodeql({
        source,
        runId: '1',
        git: repo.git,
        readJson,
        maxDistance: 2,
      }),
      /MEET_RELEASE_CODEQL_MISSING/
    );
    assert.equal(MAX_CODEQL_ANCESTOR_DISTANCE, 200);
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-3 reads the production marker like findLastSuccessfulDeploymentSha', async () => {
  const a = 'a'.repeat(40);
  const b = 'b'.repeat(40);
  const c = 'c'.repeat(40);
  const wrongWorkflow = {
    markerKind: 'deployment',
    refName: 'production',
    workflowName: 'supabase-staging.yaml',
  };
  const wrongRef = {
    markerKind: 'deployment',
    refName: 'main',
    workflowName: 'supabase-production.yaml',
  };
  const build = {
    markerKind: 'build',
    refName: 'production',
    workflowName: 'supabase-production.yaml',
  };
  const { readJson } = github({
    markers: [
      marker(a, { payload: wrongWorkflow }),
      marker(a, { payload: wrongRef }),
      marker(a, { payload: build }),
      marker(a, { payload: '{not json' }),
      marker('short'),
      marker(b, { statuses: [{ state: 'failure' }, { state: 'success' }] }),
      marker(b, { statuses: [] }),
      marker(c, {
        payload: JSON.stringify({
          markerKind: 'deployment',
          refName: 'production',
          workflowName: 'supabase-production.yaml',
          sha: c,
          runId: String(MARKER_RUN + 7),
          runAttempt: '1',
        }),
      }),
      marker(a),
    ],
  });
  assert.deepEqual(await productionMigrationMarker(readJson), {
    id: 107,
    sha: c,
  });
  await assert.rejects(
    productionMigrationMarker(github({ markers: [] }).readJson),
    /MEET_RELEASE_MIGRATION_MARKER_MISSING/
  );
  await assert.rejects(
    productionMigrationMarker(async () => ({})),
    /MEET_RELEASE_CI_RESPONSE/
  );
});

test('EP-3 admits a source with no migration beyond the production marker', async () => {
  const repo = repository();
  try {
    repo.commit('root', { 'apps/database/supabase/migrations/001.sql': 'a' });
    const applied = repo.commit('applied', {
      'apps/database/supabase/migrations/002.sql': 'b',
    });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'c' });
    const { readJson } = github({ markers: [marker(applied)] });
    const receipt = await admitMigrations({ source, git: repo.git, readJson });
    assert.equal(receipt.marker.sha, applied);
    assert.equal(receipt.relation, 'marker-is-ancestor');
    // Marker equal to the source has nothing pending either.
    assert.equal(
      (
        await admitMigrations({
          source,
          git: repo.git,
          readJson: github({ markers: [marker(source)] }).readJson,
        })
      ).pending,
      0
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-3 refuses a source whose migrations production has not confirmed', async () => {
  const repo = repository();
  try {
    const applied = repo.commit('applied', {
      'apps/database/supabase/migrations/001.sql': 'a',
    });
    repo.commit('migration', { [MIGRATION]: 'create table t();' });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'c' });
    const { readJson } = github({ markers: [marker(applied)] });
    await assert.rejects(
      admitMigrations({ source, git: repo.git, readJson }),
      (error) => {
        assert.equal(error.guardCode, 'MEET_RELEASE_MIGRATIONS_PENDING');
        assert.deepEqual(error.detail.pending, {
          count: 1,
          files: [MIGRATION],
        });
        assert.equal(error.detail.marker, applied);
        return true;
      }
    );
    // Edits, deletes and non-SQL files under a migrations directory count
    // too, and so does a migrations directory of another database package.
    for (const files of [
      { 'apps/database/supabase/migrations/001.sql': 'changed' },
      { 'apps/database/supabase/migrations/001.sql': null },
      { 'apps/database/supabase/migrations/notes.txt': 'x' },
      { 'apps/other/supabase/migrations/003.sql': 'x' },
    ]) {
      const next = repository();
      try {
        const base = next.commit('applied', {
          'apps/database/supabase/migrations/001.sql': 'a',
        });
        const head = next.commit('change', files);
        await assert.rejects(
          admitMigrations({
            source: head,
            git: next.git,
            readJson: github({ markers: [marker(base)] }).readJson,
          }),
          /MEET_RELEASE_MIGRATIONS_PENDING/,
          JSON.stringify(files)
        );
      } finally {
        rmSync(next.root, { recursive: true, force: true });
      }
    }
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-3 fails closed on a missing, unknown or divergent marker', async () => {
  const repo = repository();
  try {
    const root = repo.commit('root', {
      'apps/database/supabase/migrations/001.sql': 'a',
    });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'a' });
    repo.git(['checkout', '-q', '-b', 'side', root]);
    const side = repo.commit('side', {
      'apps/database/supabase/migrations/002.sql': 'b',
    });
    repo.git(['checkout', '-q', 'main']);
    await assert.rejects(
      admitMigrations({
        source,
        git: repo.git,
        readJson: github({ markers: [] }).readJson,
      }),
      /MEET_RELEASE_MIGRATION_MARKER_MISSING/
    );
    await assert.rejects(
      admitMigrations({
        source,
        git: repo.git,
        readJson: github({ markers: [marker('f'.repeat(40))] }).readJson,
      }),
      /MEET_RELEASE_MIGRATION_MARKER_UNKNOWN/
    );
    await assert.rejects(
      admitMigrations({
        source,
        git: repo.git,
        readJson: github({ markers: [marker(side)] }).readJson,
      }),
      /MEET_RELEASE_MIGRATION_DIVERGENT/
    );
    // A source behind the marker carries only applied migrations.
    assert.equal(
      (
        await admitMigrations({
          source: root,
          git: repo.git,
          readJson: github({ markers: [marker(source)] }).readJson,
        })
      ).relation,
      'source-behind-marker'
    );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});

test('EP-3 refuses a source that lists no migrations', async () => {
  const repo = repository();
  try {
    const applied = repo.commit('applied', { 'apps/meet/a.ts': 'a' });
    const source = repo.commit('code', { 'apps/meet/a.ts': 'b' });
    for (const sha of [applied, source])
      await assert.rejects(
        admitMigrations({
          source,
          git: repo.git,
          readJson: github({ markers: [marker(sha)] }).readJson,
        }),
        /MEET_RELEASE_MIGRATIONS_UNLISTED/
      );
  } finally {
    rmSync(repo.root, { recursive: true, force: true });
  }
});
