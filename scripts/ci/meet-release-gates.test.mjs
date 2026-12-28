import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import test from 'node:test';
import {
  MARKER_RUN,
  MIGRATION,
  github,
  marker,
  repository,
} from './meet-release-gates-fixture.mjs';
import {
  admitMigrations,
  parseRawDiff,
  productionMigrationMarker,
} from './meet-release-gates.mjs';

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
