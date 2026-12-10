import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { setup, sha } from './wave1-native-production-test-helper.mjs';

const require = createRequire(import.meta.url);
const { readWorkflow } = require('./workflow-yaml-test-helper');

function preflight(t) {
  const fixture = setup(t);
  const env = { ...fixture.env };
  delete env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  env.GITHUB_STEP_SUMMARY = join(env.RUNNER_TEMP, 'summary.md');
  writeFileSync(env.GITHUB_STEP_SUMMARY, 'Existing summary\n');
  const receiptPath = join(
    env.RUNNER_TEMP,
    'calendar-production-preflight-failure.json'
  );
  const log = t.mock.method(console, 'error', () => {});
  return {
    ...fixture,
    run: (options) =>
      fixture.run({ argv: ['calendar', sha, 'preflight'], env, ...options }),
    receiptPath,
    readFailure: () => JSON.parse(readFileSync(receiptPath, 'utf8')),
    publicOutput: () =>
      log.mock.calls.map(({ arguments: args }) => args.join(' ')).join('\n') +
      readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'),
  };
}

test('a failed Cloudflare read names the check before a publication receipt exists', async (t) => {
  const p = preflight(t);
  await assert.rejects(
    p.run({
      fetcher: (url, options) =>
        url.endsWith('/subdomain')
          ? new Response('opaque-provider-response', { status: 403 })
          : p.fetcher(url, options),
    }),
    /403/
  );
  const failure = p.readFailure();
  assert.equal(failure.app, 'calendar');
  assert.equal(failure.worker, 'tuturuuu-calendar');
  assert.equal(failure.step, 'Read-only production preflight');
  assert.equal(failure.check, 'Cloudflare Workers subdomain settings');
  assert.equal(failure.target, 'tuturuuu-calendar');
  assert.equal(failure.expected, 'HTTP 2xx with JSON');
  assert.equal(failure.actual, 'HTTP 403');
  assert.equal(failure.exitCode, 1);
  assert.equal(statSync(p.receiptPath).mode & 0o777, 0o600);
  assert.equal(
    existsSync(join(p.env.RUNNER_TEMP, 'calendar-production-publication.json')),
    false
  );
  assert.equal(p.state.writes, 0);
  assert.match(
    p.publicOutput(),
    /Workers subdomain settings.*tuturuuu-calendar/
  );
  assert.match(p.publicOutput(), /HTTP 403/);
  assert.doesNotMatch(p.publicOutput(), /opaque-provider-response/);
});

test('a rejected GitHub history read identifies the workflow and page', async (t) => {
  const p = preflight(t);
  await assert.rejects(
    p.run({
      fetcher: (url, options) =>
        url.includes('/workflows/vercel-production.yaml/runs?')
          ? new Response('opaque-provider-response', { status: 403 })
          : p.fetcher(url, options),
    }),
    /403/
  );
  const failure = p.readFailure();
  assert.equal(failure.check, 'GitHub publication workflow runs');
  assert.equal(failure.target, 'vercel-production.yaml (page 1)');
  assert.equal(failure.actual, 'HTTP 403');
  assert.equal(p.state.writes, 0);
});

test('an unknown status on comparison page 2 is diagnosed and refuses before upload', async (t) => {
  const p = preflight(t);
  p.state.liveSha = 'b'.repeat(40);
  let comparison;
  await assert.rejects(
    p.run({
      fetcher: (url, options) => {
        if (!url.includes('/compare/')) return p.fetcher(url, options);
        comparison = new URL(url);
        return Response.json({ status: 'unknown' });
      },
    }),
    /Invalid GitHub compare summary/u
  );
  assert.equal(comparison.search, '?per_page=1&page=2');
  const failure = p.readFailure();
  assert.equal(failure.check, 'GitHub publication source comparison');
  assert.equal(failure.target, 'tuturuuu-calendar');
  assert.doesNotMatch(p.publicOutput(), /\/compare\/|per_page=/u);
  assert.equal(p.state.writes, 0);
});

test('a partial serving comparison is diagnosed and refuses before upload', async (t) => {
  const p = preflight(t);
  p.state.liveSha = 'b'.repeat(40);
  await assert.rejects(
    p.run({
      fetcher: (url, options) =>
        url.includes('/compare/')
          ? Response.json(
              { status: 'behind' },
              {
                status: 206,
                headers: { 'content-range': 'bytes 0-18/150' },
              }
            )
          : p.fetcher(url, options),
    }),
    /HTTP 206/u
  );
  const failure = p.readFailure();
  assert.equal(failure.check, 'GitHub publication source comparison');
  assert.equal(failure.actual, 'HTTP 206');
  assert.equal(p.state.writes, 0);
});

test('a missing binding receipt uses the binding name and no provider values', async (t) => {
  const p = preflight(t);
  await assert.rejects(
    p.run({
      fetcher: (url, options) =>
        url.endsWith('/secrets')
          ? Response.json({
              success: true,
              result: [
                { name: 'SUPABASE_SECRET_KEY', value: 'opaque-binding-value' },
              ],
            })
          : p.fetcher(url, options),
    }),
    /Missing production secret name/
  );
  const failure = p.readFailure();
  assert.equal(failure.check, 'Cloudflare required secret binding');
  assert.equal(failure.target, 'NEXT_PUBLIC_SUPABASE_URL');
  assert.equal(failure.actual, 'boolean (value withheld)');
  assert.match(failure.source, /wave1-native-production\.mjs:\d+$/);
  assert.doesNotMatch(
    p.publicOutput() + JSON.stringify(failure),
    /opaque-binding-value/
  );
});

test('preflight keeps only allowlisted stderr fields in the receipt and logs', async (t) => {
  const p = preflight(t);
  const samples = [
    'blue-carpet',
    ['ghp', 'A'.repeat(36)].join('_'),
    'Bearer synthetic-bearer',
    'key=synthetic-key',
    'https://integration:synthetic-password@example.test/private?token=synthetic-query',
    '::error::injected',
  ];
  await assert.rejects(
    p.run({
      exec: () => {
        throw Object.assign(new Error('opaque-child-message'), {
          status: 23,
          stderr: Buffer.from(`[ERROR] ${samples.join(' ')} [code: 1234]\n`),
        });
      },
    })
  );
  const failure = p.readFailure();
  assert.equal(failure.check, 'Build Output dry run and upload limits');
  assert.equal(failure.childExitCode, 23);
  assert.deepEqual(failure.stderrTail, [{ code: 1234, message: '[REDACTED]' }]);
  for (const output of [JSON.stringify(failure), p.publicOutput()]) {
    for (const sample of [...samples, 'opaque-child-message']) {
      assert.equal(output.includes(sample), false, 'untrusted text escaped');
    }
  }
  assert.equal(p.state.writes, 0);
});

test('an unexpected Cloudflare scalar appears only as a type in all three sinks', async (t) => {
  const p = preflight(t);
  const unexpected = 381924576;
  await assert.rejects(
    p.run({
      fetcher: (url, options) =>
        url.endsWith('/subdomain')
          ? Response.json({
              success: true,
              result: { enabled: false, previews_enabled: unexpected },
            })
          : p.fetcher(url, options),
    })
  );
  const failure = p.readFailure();
  assert.equal(failure.check, 'Cloudflare preview serving');
  assert.equal(failure.actual, 'number (value withheld)');
  assert.equal(failure.assertion.actual, 'number (value withheld)');
  for (const content of [JSON.stringify(failure), p.publicOutput()]) {
    assert.equal(
      content.includes(String(unexpected)),
      false,
      'provider scalar escaped'
    );
  }
});

test('code-free subprocess stderr keeps only a fixed redaction marker', async (t) => {
  const p = preflight(t);
  const headline = 'opaque-headline-free-text';
  await assert.rejects(
    p.run({
      exec: () => {
        throw Object.assign(new Error('fixture dry run error'), {
          status: 4,
          stderr: Buffer.from('[ERROR] ' + headline + '\n'),
        });
      },
    })
  );
  const failure = p.readFailure();
  assert.deepEqual(failure.stderrTail, [{ message: '[REDACTED]' }]);
  assert.equal(failure.childExitCode, 4);
  for (const content of [JSON.stringify(failure), p.publicOutput()]) {
    assert.equal(content.includes(headline), false, 'code-free stderr escaped');
  }
});

for (const [label, secondPage] of [
  ['schema', { total_count: 2, jobs: 'invalid fixture shape' }],
  ['pagination', { total_count: 2, jobs: [] }],
]) {
  test(
    'a job-page ' + label + ' failure preserves the run, attempt and page',
    async (t) => {
      const p = preflight(t);
      await assert.rejects(
        p.run({
          fetcher: (url, options) => {
            if (!url.includes('/runs/123/attempts/1/jobs?'))
              return p.fetcher(url, options);
            return Response.json(
              new URL(url).searchParams.get('page') === '1'
                ? { total_count: 2, jobs: [{}] }
                : secondPage
            );
          },
        }),
        /Unknown earlier upload status/u
      );
      const failure = p.readFailure();
      assert.equal(failure.check, 'GitHub publication run attempt jobs');
      assert.equal(
        failure.target,
        'tuturuuu-calendar (run 123, attempt 1) (page 2)'
      );
      assert.match(p.publicOutput(), /run 123, attempt 1.*page 2/u);
    }
  );
}

test('conflicting publication archive entry names stay out of parent stderr', () => {
  const expected = 'calendar-production-publication.json';
  const unexpected = 'opaque-archive-name'.padEnd(expected.length, 'x');
  const archive = spawnSync(
    'python3',
    [
      '-I',
      '-c',
      [
        'import io, sys, zipfile',
        'archive = io.BytesIO()',
        'with zipfile.ZipFile(archive, "w") as out:',
        ' out.writestr(sys.argv[1], "{}")',
        'sys.stdout.buffer.write(archive.getvalue().replace(sys.argv[1].encode(), sys.argv[2].encode(), 1))',
      ].join('\n'),
      expected,
      unexpected,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  assert.equal(archive.status, 0);
  const script = [
    'import { readFileSync } from "node:fs";',
    'import { publicationReceipt } from ' +
      JSON.stringify(
        new URL('./wave1-native-production-history.mjs', import.meta.url).href
      ) +
      ';',
    'try {',
    ' await publicationReceipt({',
    '  url: "https://api.github.com/repos/fixture/repo/actions/artifacts/1/zip",',
    '  env: { GITHUB_TOKEN: "fixture", PATH: process.env.PATH }, app: "calendar",',
    '  fetcher: async (url) => url.includes("api.github.com")',
    '    ? new Response(null, { status: 302, headers: { location: "https://fixture.blob.core.windows.net/receipt" } })',
    '    : new Response(readFileSync(0)),',
    ' });',
    ' process.exitCode = 2;',
    '} catch (error) { console.error(error.message); process.exitCode = 1; }',
  ].join('\n');
  const result = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', script],
    {
      input: archive.stdout,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Publication receipt archive decode failed/u);
  assert.doesNotMatch(
    result.stderr,
    /Traceback|BadZipFile|opaque-archive-name/u
  );
  assert.doesNotMatch(result.stdout, /opaque-archive-name/u);
});

test('the CLI reports an early assertion and exits 1 with a failure receipt', (t) => {
  const p = preflight(t);
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('./wave1-native-production.mjs', import.meta.url)),
      'calendar',
      'untrusted-argument',
      'preflight',
    ],
    { env: { RUNNER_TEMP: p.env.RUNNER_TEMP }, encoding: 'utf8' }
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /publication arguments/);
  assert.doesNotMatch(result.stderr, /untrusted-argument/);
  assert.equal(p.readFailure().check, 'publication arguments');
  assert.equal(p.readFailure().sha, undefined);
});

test('workflow uploads only the failure receipt even if preflight fails', () => {
  const workflow = readWorkflow('wave1-native-production.yaml');
  const publish = workflow.jobs.publish;
  const receipt = publish.steps.find((step) =>
    step.name?.startsWith('Retain production preflight failure receipt')
  );
  assert.match(
    receipt.if,
    /failure\(\).*steps\.preflight\.outcome == 'failure'/
  );
  assert.equal(
    receipt.with.path,
    '${{ runner.temp }}/${{ inputs.app }}-production-preflight-failure.json'
  );
  assert.match(receipt.with.name, /github\.run_attempt/);
  assert.equal(receipt.with['retention-days'], 90);
  assert.equal(receipt.env, undefined);
});
