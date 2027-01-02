import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(
  new URL('./check-pending-migrations.mjs', import.meta.url)
);
const base = { version: '20261201000000', name: 'base', sql: 'select 0;\n' };
const files = [
  {
    version: '20261202000000',
    name: 'first',
    sql: "-- Adds one.\nbegin;\n\nselect ';' as kept;\ncommit;\n",
    statements: ['-- Adds one.\nbegin', "select ';' as kept", 'commit'],
  },
  {
    version: '20261203000000',
    name: 'second',
    sql: 'select 2;',
    statements: ['select 2'],
  },
  {
    version: '20261204000000',
    name: 'third',
    sql: 'select 3;\n-- The end.\n',
    statements: ['select 3', '-- The end.'],
  },
];
const versions = files.map(({ version }) => version);
const recordOf = (count) =>
  files
    .slice(0, count)
    .map(({ version, name, statements }) => ({ version, name, statements }));

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'check-pending-migrations-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const database = join(dir, 'apps/database');
  const migrations = join(database, 'supabase/migrations');
  const bin = join(dir, 'bin');
  mkdirSync(migrations, { recursive: true });
  mkdirSync(bin);
  const git = (...args) =>
    execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.name', 'CI Fixture');
  git('config', 'user.email', 'ci@example.com');
  git('config', 'core.hooksPath', '/dev/null');
  git('config', 'commit.gpgsign', 'false');
  const write = ({ version, name, sql }) =>
    writeFileSync(join(migrations, `${version}_${name}.sql`), sql);
  const commit = () => {
    git('add', '--', 'apps');
    git('commit', '-qm', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  write(base);
  const marker = commit();
  files.forEach(write);
  let target = commit();

  const calls = join(dir, 'calls');
  const answer = join(dir, 'answer');
  writeFileSync(
    join(bin, 'supabase'),
    '#!/bin/sh\nprintf \'%s\\n\' "$@" > "$CALLS"\ncat "$ANSWER"\n',
    { mode: 0o755 }
  );

  /** Runs the check against a production that recorded these versions. */
  function check({
    remote = [],
    record = recordOf(remote.length),
    expected = versions,
    phase = 'before',
    local = [base.version, ...versions],
  }) {
    rmSync(calls, { force: true });
    writeFileSync(
      answer,
      typeof record === 'string'
        ? record
        : JSON.stringify([{ record: JSON.stringify(record) }])
    );
    const applied = new Set([base.version, ...remote]);
    const time = (v) =>
      `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)} 00:00:00`;
    const rows = [...new Set([...local, ...remote])]
      .sort()
      .map(
        (v) =>
          `${local.includes(v) ? v : ''} | ${applied.has(v) ? v : ''} | ${time(v)}`
      );
    const result = spawnSync(process.execPath, [script, phase], {
      cwd: database,
      encoding: 'utf8',
      input: [
        'Local | Remote | Time (UTC)',
        '------|--------|-----------',
        ...rows,
      ].join('\n'),
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        BASE_SHA: marker,
        GITHUB_SHA: target,
        EXPECTED_PENDING_VERSIONS: JSON.stringify(expected),
        CALLS: calls,
        ANSWER: answer,
      },
    });
    return {
      status: result.status,
      error: result.stderr,
      query: existsSync(calls)
        ? readFileSync(calls, 'utf8').trimEnd().split('\n')
        : null,
    };
  }

  return {
    check,
    /** Changes the files on main and commits them. */
    change(edit) {
      edit({ write, migrations, git });
      target = commit();
    },
  };
}

test('a run from the marker reads nothing beyond the listing', (t) => {
  const { check } = setup(t);
  const { status, query } = check({ remote: [] });
  assert.equal(status, 0);
  assert.equal(query, null);
});

test('a run goes on after a stop behind any file of the range', (t) => {
  const { check } = setup(t);
  for (const count of [1, 2, 3]) {
    const remote = versions.slice(0, count);
    const { status, query, error } = check({ remote });
    assert.equal(status, 0, error);
    assert.deepEqual(query.slice(0, 4), [
      'db',
      'query',
      '--read-only',
      '--remote',
    ]);
    for (const version of versions) {
      assert.equal(
        query.at(-1).includes(`'${version}'`),
        remote.includes(version)
      );
    }
  }
  const complete = check({ remote: versions, phase: 'after' });
  assert.equal(complete.status, 0);
  assert.equal(complete.query, null);
});

test('a repaired file and a new one behind it continue the same range', (t) => {
  const { check, change } = setup(t);
  const extra = { version: '20261205000000', name: 'extra', sql: 'select 5;' };
  change(({ write }) => {
    write({ ...files[1], sql: 'select 2 as repaired;' });
    write(extra);
  });
  const local = [base.version, ...versions, extra.version];
  const expected = [...versions, extra.version];
  const stopped = { local, expected, remote: versions.slice(0, 1) };
  assert.equal(check(stopped).status, 0);
  assert.equal(check({ ...stopped, expected: versions }).status, 1);
  // Production already holds the original of the edited file.
  const late = check({ ...stopped, remote: versions.slice(0, 2) });
  assert.equal(late.status, 1);
  assert.match(late.error, /20261203000000 on main differs/);
});

test('what somebody typed never makes a file applied', (t) => {
  const { check } = setup(t);
  const remote = versions.slice(0, 1);
  const { status, query } = check({ remote, expected: versions.slice(1) });
  assert.equal(status, 1);
  assert.equal(query, null);
});

test('a gap or a file unknown to main stops before the record is read', (t) => {
  const { check } = setup(t);
  for (const remote of [
    [versions[1]],
    [versions[0], versions[2]],
    [versions[0], '20261202120000'],
  ]) {
    const { status, query } = check({ remote });
    assert.equal(status, 1, remote.join());
    assert.equal(query, null, remote.join());
  }
});

test('the record must hold the number, name and content of main', (t) => {
  const { check } = setup(t);
  const [row] = recordOf(1);
  const remote = versions.slice(0, 1);
  for (const [label, record] of [
    ['no row', null],
    ['no rows', []],
    ['another number', [{ ...row, version: versions[1] }]],
    ['one row too many', recordOf(2)],
    ['another name', [{ ...row, name: 'other' }]],
    ['no name', [{ ...row, name: null }]],
    ['no content', [{ ...row, statements: null }]],
    ['empty content', [{ ...row, statements: [] }]],
    ['a missing statement', [{ ...row, statements: row.statements.slice(1) }]],
    ['no last statement', [{ ...row, statements: row.statements.slice(0, 2) }]],
    [
      'another statement',
      [{ ...row, statements: row.statements.with(1, "select ',' as kept") }],
    ],
    [
      'a split statement',
      [
        {
          ...row,
          statements: ['-- Adds one.', 'begin', ...row.statements.slice(1)],
        },
      ],
    ],
    ['an empty statement', [{ ...row, statements: [...row.statements, ''] }]],
    ['no JSON', 'failed'],
    ['no answer', '[]'],
  ]) {
    assert.equal(check({ remote, record }).status, 1, label);
  }
  assert.equal(check({ remote }).status, 0);
});

test('the read-only proof compares the newest applied file', (t) => {
  const { check } = setup(t);
  const remote = versions.slice(0, 2);
  const newest = { remote, phase: 'record', record: recordOf(2).slice(1) };
  const { status, query } = check(newest);
  assert.equal(status, 0);
  assert.match(query.at(-1), /in \('20261203000000'\)/);
  assert.equal(
    check({ ...newest, record: [{ ...newest.record[0], name: 'other' }] })
      .status,
    1
  );
  assert.equal(check({ ...newest, record: '[]' }).status, 1);
});
