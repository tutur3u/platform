// Shell-level release checks split from wave1-mail-release-artifact.test.mjs:
// every production run script parses, and release-artifact shells seal a
// fixture receipt while refusing fixture inputs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { comparisonFor } from './github-compare-test-fixtures.mjs';
import { fileURLToPath } from 'node:url';
import { publicInputsDigest } from './wave1-native-artifact.mjs';
import { profileFor } from './wave1-native-profile.mjs';
import {
  assertMainReleaseAdmission,
  assertReleaseCandidateOnMain,
  FIXTURE_PUBLIC_INPUTS_SHA256,
  MAIL_PRODUCTION_HOST,
  releaseCandidateRef,
  stampReleaseSeal,
} from './wave1-release-inputs.mjs';

const workflow = readFileSync(
  new URL(
    '../../.github/workflows/wave1-native-production.yaml',
    import.meta.url
  ),
  'utf8'
);
const fixtureUrl = 'https://wave1-ci.supabase.invalid';
const fixtureKey = 'sb_publishable_wave1_ci_placeholder';
const mailUrl = `https://${MAIL_PRODUCTION_HOST}`;
const mailKey = 'sb_publishable_mail_production';

// GitHub Actions writes a `run: |` body after stripping the first content
// line's indent. A quoted heredoc then ends only on a column-0 terminator.
function workflowRunScripts(text) {
  const lines = text.split('\n');
  const scripts = [];
  for (let i = 0; i < lines.length; i++) {
    const block = lines[i].match(/^(\s*)run:\s*\|(-)?\s*$/);
    if (block) {
      const parent = block[1].length;
      const body = [];
      let contentIndent = null;
      let j = i + 1;
      for (; j < lines.length; j++) {
        const line = lines[j];
        if (line.trim() === '') {
          body.push('');
          continue;
        }
        const indent = line.match(/^ */)?.[0].length ?? 0;
        if (contentIndent === null) {
          if (indent <= parent) break;
          contentIndent = indent;
        } else if (indent < contentIndent) {
          break;
        }
        body.push(line.slice(contentIndent));
      }
      i = j - 1;
      scripts.push(`${body.join('\n')}\n`);
      continue;
    }
    const inline = lines[i].match(/^\s*run:\s*(.+)$/);
    if (inline && !inline[1].startsWith('|') && !inline[1].startsWith('>')) {
      scripts.push(`${inline[1]}\n`);
    }
  }
  return scripts;
}

function releaseScript(marker) {
  const script = workflowRunScripts(workflow).find((item) =>
    item.includes(marker)
  );
  assert.ok(script, marker);
  return script;
}

function runReleaseStep(script, env, seed) {
  const root = mkdtempSync(join(tmpdir(), 'wave1-release-shell-'));
  try {
    const bin = join(root, 'bin');
    mkdirSync(bin, { mode: 0o700 });
    const realNode = JSON.stringify(process.execPath);
    const receiptWriter = join(root, 'prepare-receipt.mjs');
    writeFileSync(
      receiptWriter,
      `import { mkdirSync, writeFileSync } from 'node:fs';
const sha = process.env.SOURCE_SHA || '';
const digest = process.env.RECEIPT_DIGEST || '';
if (!/^[0-9a-f]{40}$/.test(sha) || !/^[0-9a-f]{64}$/.test(digest)) process.exit(95);
mkdirSync('apps/' + process.env.APP, { recursive: true });
writeFileSync(
  'apps/' + process.env.APP + '/wave1-artifact.json',
  JSON.stringify({ schema: 1, sha, publicInputsSha256: digest }, null, 2) + '\\n'
);
`
    );
    chmodSync(receiptWriter, 0o600);
    const nodeStub = join(bin, 'node');
    writeFileSync(
      nodeStub,
      `#!/bin/bash
set -euo pipefail
real=${realNode}
if [[ "\${1:-}" == "--input-type=module" ]]; then
  exec "$real" "$@"
fi
if [[ "\${1:-}" == "scripts/ci/wave1-native-artifact.mjs" && "\${2:-}" == "prepare" ]]; then
  [[ "\${3:-}" == "$APP" && "\${4:-}" == "production" && "\${5:-}" == "$SOURCE_SHA" ]] || exit 96
  exec "$real" ${JSON.stringify(receiptWriter)}
fi
case "\${1:-}" in
  scripts/ci/wave1-native-artifact.mjs|scripts/ci/wave1-native-runtime.mjs|scripts/ci/wave1-native-publish.mjs|scripts/ci/mail-host-scan.mjs)
    exit 0
    ;;
esac
echo "unexpected node invocation" >&2
exit 97
`
    );
    chmodSync(nodeStub, 0o700);
    const gitStub = join(bin, 'git');
    writeFileSync(
      gitStub,
      `#!/bin/bash
set -euo pipefail
if [[ "\${1:-}" == "rev-parse" && "\${2:-}" == "HEAD" ]]; then
  printf '%s\\n' "$SOURCE_SHA"
  exit 0
fi
echo "unexpected git invocation" >&2
exit 97
`
    );
    chmodSync(gitStub, 0o700);
    const pythonStub = join(bin, 'python3');
    writeFileSync(
      pythonStub,
      `#!/bin/bash
set -euo pipefail
if [[ "\${1:-}" == "scripts/ci/wave1-native-archive.py" ]]; then
  exit 0
fi
echo "unexpected python invocation" >&2
exit 97
`
    );
    chmodSync(pythonStub, 0o700);
    symlinkSync(
      fileURLToPath(new URL('..', import.meta.url)),
      join(root, 'scripts')
    );
    if (seed) {
      const appDir = join(root, 'apps', env.APP);
      mkdirSync(appDir, { recursive: true, mode: 0o700 });
      writeFileSync(
        join(appDir, 'wave1-artifact.json'),
        `${JSON.stringify(seed, null, 2)}\n`,
        {
          mode: 0o600,
        }
      );
    }
    const step = join(root, 'step.sh');
    writeFileSync(step, script, { mode: 0o600 });
    const githubEnv = join(root, 'github.env');
    writeFileSync(githubEnv, '', { mode: 0o600 });
    const result = spawnSync('/bin/bash', ['-e', '-o', 'pipefail', step], {
      cwd: root,
      encoding: 'utf8',
      timeout: 20000,
      env: {
        PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
        TMPDIR: tmpdir(),
        APP: env.APP,
        SOURCE_SHA: env.SOURCE_SHA,
        RELEASE_ARTIFACT: env.RELEASE_ARTIFACT,
        REQUESTED_SHA: env.REQUESTED_SHA,
        INPUT_ENVIRONMENT: env.INPUT_ENVIRONMENT,
        GITHUB_REF: env.GITHUB_REF,
        GITHUB_SHA: env.GITHUB_SHA,
        GITHUB_ENV: githubEnv,
        RUNNER_TEMP: join(root, 'runner'),
        NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL || '',
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
          env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '',
        RECEIPT_DIGEST: env.RECEIPT_DIGEST || '',
      },
    });
    const receiptPath = join(root, 'apps', env.APP, 'wave1-artifact.json');
    let receipt = null;
    try {
      receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
    } catch {
      receipt = null;
    }
    return {
      status: result.status,
      stderr: result.stderr || '',
      receipt,
      githubEnv: readFileSync(githubEnv, 'utf8'),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('every production run script parses, and release heredocs end at column 0', () => {
  const scripts = workflowRunScripts(workflow);
  assert.ok(scripts.length >= 10);
  for (const script of scripts) {
    const parsed = spawnSync('/bin/bash', ['-n'], {
      input: script,
      encoding: 'utf8',
    });
    assert.equal(parsed.status, 0, parsed.stderr);
  }
  for (const marker of [
    'assertMainReleaseAdmission',
    'assertReleaseInputs',
    'stampReleaseSeal',
    'assertRestoredReleaseSeal',
  ]) {
    const script = scripts.find((item) => item.includes(marker));
    assert.ok(script, marker);
    assert.match(script, /<<'JS'\n/);
    assert.match(script, /^JS$/m);
    assert.doesNotMatch(script, /^[ \t]+JS$/m);
  }
});

test('release-artifact shells seal a fixture receipt and refuse fixture inputs', () => {
  const sha = 'd'.repeat(40);
  const admitted = {
    APP: 'mail',
    SOURCE_SHA: sha,
    RELEASE_ARTIFACT: 'true',
    REQUESTED_SHA: sha,
    INPUT_ENVIRONMENT: 'wave1-mail-production',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_SHA: sha,
    NEXT_PUBLIC_SUPABASE_URL: mailUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: mailKey,
  };
  const digest = publicInputsDigest(admitted);
  assert.notEqual(digest, FIXTURE_PUBLIC_INPUTS_SHA256);
  const sealed = stampReleaseSeal(
    { schema: 1, sha, publicInputsSha256: digest },
    admitted
  );

  const admission = runReleaseStep(
    releaseScript('assertMainReleaseAdmission'),
    admitted
  );
  assert.equal(admission.status, 0, admission.stderr);
  const refusedRef = runReleaseStep(
    releaseScript('assertMainReleaseAdmission'),
    {
      ...admitted,
      GITHUB_REF: 'refs/heads/production',
    }
  );
  assert.notEqual(refusedRef.status, 0);
  assert.match(refusedRef.stderr, /only on refs\/heads\/main/);
  const refusedCandidate = runReleaseStep(
    releaseScript('assertMainReleaseAdmission'),
    {
      ...admitted,
      GITHUB_REF: `refs/heads/release-candidate/${'e'.repeat(40)}`,
    }
  );
  assert.notEqual(refusedCandidate.status, 0);
  assert.match(
    refusedCandidate.stderr,
    /release-candidate ref of its own commit/
  );
  assert.equal(refusedRef.stderr.includes(mailKey), false);
  assert.equal(refusedRef.stderr.includes(mailUrl), false);

  const configured = runReleaseStep(
    releaseScript('assertReleaseInputs'),
    admitted
  );
  assert.equal(configured.status, 0, configured.stderr);
  const host = profileFor('mail', 'production').host;
  assert.match(
    configured.githubEnv,
    new RegExp(`NEXT_PUBLIC_APP_URL=https://${host}\\n`)
  );
  assert.equal(configured.githubEnv.includes(mailKey), false);
  const refusedInvalid = runReleaseStep(releaseScript('assertReleaseInputs'), {
    ...admitted,
    NEXT_PUBLIC_SUPABASE_URL: fixtureUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
  });
  assert.notEqual(refusedInvalid.status, 0);
  assert.match(refusedInvalid.stderr, /Production public inputs are required/);
  assert.equal(refusedInvalid.stderr.includes(fixtureKey), false);
  assert.equal(refusedInvalid.stderr.includes(fixtureUrl), false);
  const refusedFixture = runReleaseStep(releaseScript('assertReleaseInputs'), {
    ...admitted,
    NEXT_PUBLIC_SUPABASE_URL: 'https://example.com',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
  });
  assert.notEqual(refusedFixture.status, 0);
  assert.match(
    refusedFixture.stderr,
    /Fixture production public inputs are refused/
  );
  assert.equal(refusedFixture.stderr.includes(fixtureKey), false);
  assert.equal(refusedFixture.stderr.includes('example.com'), false);

  const prepared = runReleaseStep(releaseScript('stampReleaseSeal'), {
    ...admitted,
    RECEIPT_DIGEST: digest,
  });
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.equal(prepared.receipt.sourceSha, sha);
  assert.equal(prepared.receipt.inputEnvironment, 'wave1-mail-production');
  assert.equal(prepared.receipt.publicInputsSha256, digest);
  const skippedSeal = runReleaseStep(releaseScript('stampReleaseSeal'), {
    ...admitted,
    RELEASE_ARTIFACT: 'false',
    RECEIPT_DIGEST: digest,
  });
  assert.equal(skippedSeal.status, 0, skippedSeal.stderr);
  assert.equal(skippedSeal.receipt.sourceSha, undefined);
  const refusedPrepare = runReleaseStep(releaseScript('stampReleaseSeal'), {
    ...admitted,
    NEXT_PUBLIC_SUPABASE_URL: fixtureUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fixtureKey,
    RECEIPT_DIGEST: FIXTURE_PUBLIC_INPUTS_SHA256,
  });
  assert.notEqual(refusedPrepare.status, 0);
  assert.match(
    refusedPrepare.stderr,
    /Fixture production public inputs are refused/
  );
  assert.equal(refusedPrepare.receipt.sourceSha, undefined);

  const restored = runReleaseStep(
    releaseScript('assertRestoredReleaseSeal'),
    {
      ...admitted,
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
    },
    sealed
  );
  assert.equal(restored.status, 0, restored.stderr);
  assert.equal(restored.receipt.publicInputsSha256, digest);
  const restoredFixture = runReleaseStep(
    releaseScript('assertRestoredReleaseSeal'),
    {
      ...admitted,
      NEXT_PUBLIC_SUPABASE_URL: '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: '',
    },
    { ...sealed, publicInputsSha256: FIXTURE_PUBLIC_INPUTS_SHA256 }
  );
  assert.notEqual(restoredFixture.status, 0);
  assert.match(restoredFixture.stderr, /Fixture publicInputsSha256 is refused/);
  assert.equal(restoredFixture.stderr.includes(mailUrl), false);
});

test('a release-candidate ref is admitted only for its own commit while it is on main', async () => {
  const sha = 'f'.repeat(40);
  const env = {
    APP: 'mail',
    RELEASE_ARTIFACT: 'true',
    REQUESTED_SHA: sha,
    INPUT_ENVIRONMENT: 'wave1-mail-production',
    GITHUB_REF: releaseCandidateRef(sha),
    GITHUB_SHA: sha,
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GH_TOKEN: 'fixture-token',
  };
  const calls = [];
  const compare =
    (body, status = 200) =>
    async (url, options) => {
      calls.push({ url, auth: options.headers.Authorization });
      return Response.json(comparisonFor(url, body.status, body), { status });
    };
  assert.deepEqual(
    await assertReleaseCandidateOnMain(
      env,
      compare({ status: 'ahead', merge_base_commit: { sha } })
    ),
    { sourceSha: sha, inputEnvironment: 'wave1-mail-production' }
  );
  assert.equal(
    calls[0].url,
    `https://api.github.com/repos/tutur3u/platform/compare/${sha}...main?per_page=1&page=2`
  );
  assert.equal(calls[0].auth, 'Bearer fixture-token');
  await assertReleaseCandidateOnMain(
    env,
    compare({ status: 'identical', merge_base_commit: { sha } })
  );
  for (const body of [
    { status: 'diverged', merge_base_commit: { sha: 'a'.repeat(40) } },
    { status: 'behind' },
    { status: 'ahead', merge_base_commit: { sha: 'a'.repeat(40) } },
  ])
    await assert.rejects(
      assertReleaseCandidateOnMain(env, compare(body)),
      /not on main|Invalid GitHub compare summary/u
    );
  await assert.rejects(
    assertReleaseCandidateOnMain(env, compare({}, 404)),
    /HTTP 404/
  );
  await assert.rejects(
    assertReleaseCandidateOnMain({ ...env, GH_TOKEN: '' }, compare({})),
    /not configured/
  );
  assert.throws(
    () => assertMainReleaseAdmission({ ...env, REQUESTED_SHA: 'a'.repeat(40) }),
    /does not match/
  );
  assert.throws(
    () =>
      assertMainReleaseAdmission({
        ...env,
        GITHUB_REF: 'refs/heads/release-candidate/other',
      }),
    /release-candidate ref of its own commit/
  );
  // Main needs no ancestry lookup.
  const before = calls.length;
  await assertReleaseCandidateOnMain(
    { ...env, GITHUB_REF: 'refs/heads/main' },
    compare({})
  );
  assert.equal(calls.length, before);
});
