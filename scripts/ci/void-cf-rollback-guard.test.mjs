// GH-446 rollback floor guard for the Meet frontend and Mastermind restores
// (Desk e E195(3), E218d, GH-1664): the decision, the source capture, the
// real Meet restore script with stubbed tools, and the workflow wiring.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import {
  ROLLBACK_SIGNER_SECRET,
  ROLLBACK_SOURCE_FLOOR,
  RollbackRefusedError,
} from './rollback-floor-guard.mjs';
import {
  guardVoidCfRollback,
  main,
  servedSource,
} from './void-cf-rollback-guard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SOURCE = 'b'.repeat(40);
const PRIOR = '11111111-1111-4111-8111-111111111111';
const ACTIVATED = '22222222-2222-4222-8222-222222222222';
const SIGNED = {
  bindings: [{ type: 'secret_text', name: ROLLBACK_SIGNER_SECRET }],
};
const env = { GITHUB_REPOSITORY: 'tutur3u/platform', GH_TOKEN: 'gh-fixture' };

function decide({
  status = 'ahead',
  detail = SIGNED,
  source = SOURCE,
  compare,
  readFails,
} = {}) {
  const reads = { compare: [], version: [] };
  const run = () =>
    guardVoidCfRollback({
      worker: 'tuturuuu-meet',
      version: PRIOR,
      source,
      env,
      fetcher: async (url, options) => {
        reads.compare.push(url);
        assert.equal(options.headers.Authorization, 'Bearer gh-fixture');
        if (compare) return compare(url);
        return Response.json(comparisonFor(url, status));
      },
      readVersion: async (id) => {
        reads.version.push(id);
        if (readFails) throw new Error('cf failed');
        return detail;
      },
    });
  return { reads, run };
}
const refused = (error) => {
  assert.ok(error instanceof RollbackRefusedError, String(error));
  assert.match(error.message, /Nothing was rolled back/);
  return true;
};

test('the void-cf guard allows a signed pre-image at or after the floor', async () => {
  const d = decide();
  await d.run();
  assert.ok(
    d.reads.compare[0].includes(`/compare/${ROLLBACK_SOURCE_FLOOR}...${SOURCE}`)
  );
  assert.deepEqual(d.reads.version, [PRIOR]);
  await decide({ status: 'identical', source: ROLLBACK_SOURCE_FLOOR }).run();
});

for (const [name, setup] of [
  ['a pre-image behind the floor', { status: 'behind' }],
  ['a pre-image diverged from the floor', { status: 'diverged' }],
  ['a pre-image without the signer', { detail: { bindings: [] } }],
  [
    'a plain-text signer',
    {
      detail: {
        bindings: [{ type: 'plain_text', name: ROLLBACK_SIGNER_SECRET }],
      },
    },
  ],
  ['signer bindings only under resources', { detail: { resources: SIGNED } }],
  ['an unreadable version', { readFails: true }],
  ['an empty captured source', { source: '' }],
  [
    'a failed compare request',
    {
      compare: () => {
        throw new TypeError('down');
      },
    },
  ],
  [
    'a compare error response',
    { compare: () => Response.json({}, { status: 404 }) },
  ],
])
  test(`the void-cf guard refuses ${name}`, async () => {
    await assert.rejects(decide(setup).run(), refused);
  });

test('an unknown source reads no version', async () => {
  const d = decide({ source: '' });
  await assert.rejects(d.run(), refused);
  assert.deepEqual(d.reads.version, []);
});

test('source capture records the served commit and never throws', () => {
  assert.equal(servedSource('u', { fetchBuild: () => SOURCE }), SOURCE);
  assert.equal(servedSource('u', { fetchBuild: () => 'main' }), '');
  assert.equal(servedSource('u', { fetchBuild: () => [SOURCE] }), '');
  assert.equal(servedSource('u', { fetchBuild: () => undefined }), '');
  assert.equal(
    servedSource('u', {
      fetchBuild: () => {
        throw Object.assign(new Error('HTTP 302'), { status: 302 });
      },
    }),
    ''
  );
});

test('the CLI refuses an unknown command and a check without a source', async () => {
  await assert.rejects(main(['nope']), /usage/);
  await assert.rejects(
    main(
      [
        'check',
        '--worker',
        'tuturuuu-meet',
        '--version',
        PRIOR,
        '--source',
        '',
      ],
      env
    ),
    refused
  );
});

// The real Meet restore script, with node and bun stubbed on PATH: the guard
// check answers from FAKE_GUARD, `serving` reads a state file, and the
// publisher CLI (run through the bun stub) records its write and moves the
// state.
function meetRestore(t, guardExit, evidence = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meet-restore-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const state = path.join(dir, 'serving');
  const writes = path.join(dir, 'writes');
  const guardCalls = path.join(dir, 'guard');
  fs.writeFileSync(state, ACTIVATED);
  fs.writeFileSync(
    path.join(bin, 'node'),
    `#!/bin/bash
for a in "$@"; do
  if [ "$a" = scripts/ci/void-cf-rollback-guard.mjs ]; then
    printf '%s\\n' "$*" >> "${guardCalls}"; exit "$FAKE_GUARD"
  fi
done
cat "${state}"
`
  );
  fs.writeFileSync(
    path.join(bin, 'bun'),
    `#!/bin/bash
printf '%s\\n' "$*" >> "${writes}"
printf '%s' "${PRIOR}" > "${state}"
`
  );
  fs.chmodSync(path.join(bin, 'node'), 0o755);
  fs.chmodSync(path.join(bin, 'bun'), 0o755);
  fs.writeFileSync(
    path.join(dir, 'meet-release-frontend-activation.json'),
    JSON.stringify({
      previous: PRIOR,
      activated: ACTIVATED,
      previousSource: SOURCE,
      ...evidence,
    })
  );
  const result = spawnSync(
    'bash',
    ['scripts/ci/meet-release-operations.sh', 'restore'],
    {
      cwd: ROOT,
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        GITHUB_SHA: 'c'.repeat(40),
        FAKE_GUARD: String(guardExit),
      },
      encoding: 'utf8',
    }
  );
  const read = (file) =>
    fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return { result, writes: read(writes), guard: read(guardCalls) };
}

test('the Meet restore writes nothing when the guard refuses', (t) => {
  const r = meetRestore(t, 1);
  assert.equal(r.result.status, 1);
  assert.equal(r.writes, '');
  assert.match(r.result.stdout, /refused by the GH-446 floor guard/);
  assert.match(
    r.guard,
    new RegExp(
      `check --worker tuturuuu-meet --version ${PRIOR} --source ${SOURCE}`
    )
  );
});

test('the Meet restore asks with an empty source when none was captured', (t) => {
  const r = meetRestore(t, 1, { previousSource: undefined });
  assert.equal(r.writes, '');
  assert.match(r.guard, /--source $/mu);
});

// The restore write's program prefix, read from the production restore line
// itself (`bun x ... <cli> versions deploy "$target@100%"`), so the recorded
// argv is pinned to the real program without restating its name here.
const MEET_RESTORE_PREFIX = (() => {
  const line = fs
    .readFileSync(
      path.join(ROOT, 'scripts/ci/meet-release-operations.sh'),
      'utf8'
    )
    .split('\n')
    .filter((text) => text.includes('versions deploy "$target@100%"'));
  assert.equal(line.length, 1, 'exactly one Meet restore write');
  const words = line[0].trim().split(/\s+/u);
  const prefix = words.slice(0, words.indexOf('versions'));
  assert.equal(prefix[0], 'bun');
  assert.ok(prefix.length >= 2, prefix.join(' '));
  return prefix.slice(1); // the bun stub records its own arguments
})();
const isMeetRestoreWrite = (recorded) =>
  recorded.startsWith(
    `${[...MEET_RESTORE_PREFIX, 'versions', 'deploy', `${PRIOR}@100%`, '--name', 'tuturuuu-meet'].join(' ')} `
  );

test('the Meet restore restores the pinned version when the guard allows', (t) => {
  const r = meetRestore(t, 0);
  assert.equal(r.result.status, 0, r.result.stdout + r.result.stderr);
  const recorded = r.writes.trim().split('\n');
  assert.equal(recorded.length, 1, r.writes);
  assert.ok(isMeetRestoreWrite(recorded[0]), recorded[0]);
  // Mutants of the recorded argv: another program, version or Worker fails.
  const program = MEET_RESTORE_PREFIX.at(-1);
  for (const [from, to] of [
    [` ${program} `, ' other-cli '],
    [PRIOR, ACTIVATED],
    ['--name tuturuuu-meet', '--name tuturuuu-other'],
  ])
    assert.ok(!isMeetRestoreWrite(recorded[0].replace(from, to)), to);
});

// Workflow wiring: each restore asks before its write, with a read-only
// compare token, and each source is captured before this run moves traffic.
const workflow = (name) =>
  fs.readFileSync(path.join(ROOT, '.github/workflows', name), 'utf8');
const step = (text, name) => {
  const start = text.indexOf(`- name: ${name}`);
  assert.ok(start > 0, `missing step ${name}`);
  const end = text.indexOf('\n      - ', start + 1);
  return text.slice(start, end < 0 ? undefined : end);
};

test('the Mastermind restore runs the guard check before its assign', () => {
  const text = workflow('mastermind-cloudflare.yaml');
  const restore = step(
    text,
    'Restore the previous version after a failed release'
  );
  const check = restore.indexOf(
    'void-cf-rollback-guard.mjs check --worker tuturuuu-mastermind --version "$baseline"'
  );
  const write = restore.indexOf(
    'void-cf-publisher.mjs assign --worker tuturuuu-mastermind --version "$baseline"'
  );
  assert.ok(check > 0 && write > check);
  assert.match(restore.slice(check, write), /exit 1/);
  assert.match(restore, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  const capture = step(text, 'Capture the serving version for rollback');
  assert.match(
    capture,
    /void-cf-rollback-guard\.mjs source --url https:\/\/mastermind\.tuturuuu\.com\/api\/build-info/
  );
});

// The Mastermind restore step's own run block, executed as Actions does
// (bash -e) with node stubbed on PATH: capture reports SERVING, the guard
// check answers from FAKE_GUARD, and assign records its write.
function runBlock(text, name) {
  const lines = step(text, name).split('\n');
  const at = lines.findIndex((line) => /^\s+run: \|\s*$/u.test(line));
  assert.ok(at > 0, `missing run block in ${name}`);
  const indent = lines[at].search(/\S/u) + 2;
  return lines
    .slice(at + 1)
    .filter((line) => line.trim() === '' || line.search(/\S/u) >= indent)
    .map((line) => line.slice(indent))
    .join('\n');
}

function mastermindRestore(
  t,
  { guardExit, serving = ACTIVATED, source = SOURCE }
) {
  const dir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'mastermind-restore-guard-')
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const writes = path.join(dir, 'writes');
  const guardCalls = path.join(dir, 'guard');
  fs.writeFileSync(
    path.join(dir, 'mastermind-rollback.json'),
    JSON.stringify({ versionId: PRIOR })
  );
  // null: no source file, as when capture could not read build-info.
  if (source !== null)
    fs.writeFileSync(path.join(dir, 'mastermind-rollback-source.txt'), source);
  fs.writeFileSync(
    path.join(bin, 'node'),
    `#!/bin/bash
case "$1 $2" in
  "scripts/ci/void-cf-rollback-guard.mjs check")
    printf '%s\\n' "$*" >> "${guardCalls}"; exit "$FAKE_GUARD" ;;
  "scripts/ci/void-cf-publisher.mjs capture")
    while [ $# -gt 0 ]; do
      [ "$1" = --out ] && printf '{"versionId":"%s"}' "$FAKE_SERVING" > "$2"
      shift
    done ;;
  "scripts/ci/void-cf-publisher.mjs assign")
    printf '%s\\n' "$*" >> "${writes}" ;;
  *) echo "unexpected node $*" >&2; exit 97 ;;
esac
`
  );
  fs.chmodSync(path.join(bin, 'node'), 0o755);
  const script = path.join(dir, 'restore.sh');
  fs.writeFileSync(
    script,
    runBlock(
      workflow('mastermind-cloudflare.yaml'),
      'Restore the previous version after a failed release'
    )
  );
  const result = spawnSync('bash', ['-e', script], {
    cwd: ROOT,
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      VERSION: ACTIVATED,
      FAKE_GUARD: String(guardExit),
      FAKE_SERVING: serving,
    },
    encoding: 'utf8',
  });
  const read = (file) =>
    fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return { result, writes: read(writes), guard: read(guardCalls) };
}

test('the Mastermind restore step writes nothing when the guard refuses', (t) => {
  const r = mastermindRestore(t, { guardExit: 1 });
  assert.equal(r.result.status, 1, r.result.stdout + r.result.stderr);
  assert.equal(r.writes, '');
  assert.match(r.result.stdout, /refused by the GH-446 floor guard/);
  assert.equal(
    r.guard.trim(),
    `scripts/ci/void-cf-rollback-guard.mjs check --worker tuturuuu-mastermind --version ${PRIOR} --source ${SOURCE}`
  );
});

test('the Mastermind restore step asks with an empty source when none was captured', (t) => {
  const r = mastermindRestore(t, { guardExit: 1, source: null });
  assert.equal(r.result.status, 1);
  assert.equal(r.writes, '');
  assert.match(r.guard, /--source $/mu);
});

test('the Mastermind restore step assigns the baseline once when the guard allows', (t) => {
  const r = mastermindRestore(t, { guardExit: 0 });
  assert.equal(r.result.status, 0, r.result.stdout + r.result.stderr);
  assert.equal(
    r.writes.trim(),
    `scripts/ci/void-cf-publisher.mjs assign --worker tuturuuu-mastermind --version ${PRIOR} --expect-current ${ACTIVATED}`
  );
});

test('the Mastermind restore step neither asks nor writes when another version serves', (t) => {
  const r = mastermindRestore(t, {
    guardExit: 0,
    serving: '33333333-3333-4333-8333-333333333333',
  });
  assert.equal(r.result.status, 0, r.result.stdout + r.result.stderr);
  assert.equal(r.guard, '');
  assert.equal(r.writes, '');
});

test('the Meet frontend records its pre-switch source and its restore can compare', () => {
  const text = workflow('meet-cloudflare.yaml');
  const deploy = step(text, 'Deploy the verified frontend');
  const source = deploy.indexOf('void-cf-rollback-guard.mjs source');
  const assign = deploy.indexOf('void-cf-publisher.mjs assign');
  assert.ok(
    source > 0 && assign > source,
    'source is captured before the switch'
  );
  assert.match(deploy, /previousSource: \$previousSource/);
  const recovery = step(text, 'Recover Meet after a failed release');
  assert.match(recovery, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(recovery, /meet-release-operations\.sh restore/);
});
