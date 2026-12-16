import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// App build workflows whose production artifact may be sealed from a verified
// refs/tags/release/<scope>/<sha12> dispatch, keyed by workflow, with the
// release scope the publisher dispatches them under.
const RELEASE_TAG_TRUST = Object.freeze({
  git: 'git',
  infrastructure: 'admin',
  learn: 'learn',
  teach: 'teach',
  nova: 'nova',
  mind: 'mind',
  whiteboards: 'whiteboards',
  pay: 'pay',
  rewise: 'rewise',
  storefront: 'storefront',
});
const RELEASE_TAG_TRUST_APPS = Object.keys(RELEASE_TAG_TRUST);

const read = (app) =>
  readFileSync(
    new URL(`../../.github/workflows/${app}-cloudflare.yaml`, import.meta.url),
    'utf8'
  );

function jobOf(workflow, needle) {
  const lines = workflow.split('\n');
  const at = lines.findIndex((line) => line.includes(needle));
  assert.ok(at >= 0, `missing ${needle}`);
  let start = at;
  while (start > 0 && !/^ {2}[a-z0-9-]+:$/u.test(lines[start])) start -= 1;
  let end = at + 1;
  while (end < lines.length && !/^ {2}[a-z0-9-]+:$/u.test(lines[end])) end += 1;
  return lines.slice(start, end);
}

for (const app of RELEASE_TAG_TRUST_APPS) {
  test(`${app}: TRUSTED comes only from the release-tag trust step`, () => {
    const workflow = read(app);
    assert.doesNotMatch(
      workflow,
      /^ +TRUSTED:/mu,
      'no workflow-defined TRUSTED'
    );
    const step = `run: node scripts/ci/release-tag-trust.mjs ${RELEASE_TAG_TRUST[app]}`;
    assert.equal(
      workflow.split('scripts/ci/release-tag-trust.mjs').length - 1,
      1
    );
    assert.equal(workflow.split(step).length - 1, 1);
    const job = jobOf(workflow, step);
    const branch = job.findIndex((line) =>
      /^ {6}BRANCH_TRUSTED: \$\{\{/u.test(line)
    );
    const decide = job.findIndex((line) => line.trim() === step);
    const reads = job
      .map((line, index) =>
        /\bTRUSTED\b/u.test(line.replaceAll('BRANCH_TRUSTED', '')) ? index : -1
      )
      .filter((index) => index >= 0);
    assert.ok(branch >= 0, 'the job defines BRANCH_TRUSTED');
    assert.ok(reads.length > 0, 'the job reads TRUSTED');
    assert.ok(
      reads.every((index) => index > decide),
      'every TRUSTED read follows the trust step'
    );
    assert.ok(
      job.some((line) =>
        line.includes(
          `${app}-cutover-\${{ env.TRUSTED == 'true' && 'production' || 'fixture' }}`
        )
      ),
      'the artifact name follows TRUSTED'
    );
  });
}

test('the branch rule never admits a tag by itself', () => {
  for (const app of RELEASE_TAG_TRUST_APPS) {
    const rule = read(app).match(/^ {6}BRANCH_TRUSTED: (.*)$/mu)?.[1] ?? '';
    assert.doesNotMatch(rule, /refs\/tags|startsWith/u, app);
  }
});

test('mind runs its production job, not its fixture job, for its own release tag', () => {
  const workflow = read('mind');
  const gate = (name) =>
    jobOf(workflow, `  ${name}:`).find((line) => line.startsWith('    if: ')) ??
    '';
  const tag =
    "(startsWith(github.ref, 'refs/tags/release/mind/') && github.event_name == 'workflow_dispatch')";
  assert.ok(gate('mind-cutover-artifact').includes(`|| ${tag}))`));
  assert.ok(gate('mind-cutover-fixture').includes(`|| ${tag}))`));
  assert.match(
    gate('mind-cutover-fixture'),
    /&& !\(\(github\.ref == 'refs\/heads\/main'/u
  );
});

test('nova bakes its public production inputs for its own release tag', () => {
  const job = jobOf(
    read('nova'),
    'run: node scripts/ci/release-tag-trust.mjs nova'
  );
  for (const name of [
    'NOVA_ABUSE_GUARD_FAMILIES',
    'NEXT_PUBLIC_SUPABASE_URL',
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  ]) {
    const line = job.find((entry) => entry.startsWith(`      ${name}: `)) ?? '';
    assert.ok(
      line.includes(
        "|| (startsWith(github.ref, 'refs/tags/release/nova/') && github.event_name == 'workflow_dispatch'))"
      ),
      name
    );
  }
});

test('roadmap builds for its own release tag only after the trust check', () => {
  const workflow = readFileSync(
    new URL('../../.github/workflows/roadmap-cloudflare.yaml', import.meta.url),
    'utf8'
  );
  const job = jobOf(workflow, '  build:');
  const gate = job.find((line) => line.startsWith('    if: ')) ?? '';
  assert.ok(
    gate.includes(
      "|| (startsWith(github.ref, 'refs/tags/release/roadmap/') && github.event_name == 'workflow_dispatch'))"
    )
  );
  const step = job.findIndex(
    (line) =>
      line.trim() === 'run: node scripts/ci/release-tag-trust.mjs roadmap'
  );
  const build = job.findIndex((line) =>
    line.includes('bun run --cwd apps/roadmap build:cloudflare')
  );
  assert.ok(step > 0 && build > step, 'the trust check runs before the build');
});

test('each trust step names the scope its publisher dispatches', () => {
  const callers = new Map();
  for (const publisher of [
    'serving-workers-production',
    'satellite-workers-production',
  ]) {
    let job = '';
    const source = readFileSync(
      new URL(`../../.github/workflows/${publisher}.yaml`, import.meta.url),
      'utf8'
    );
    for (const line of source.split('\n')) {
      const header = /^ {2}([a-z0-9-]+):$/u.exec(line);
      if (header) job = header[1];
      const call =
        /uses: \.\/\.github\/workflows\/([a-z0-9-]+)-cloudflare\.yaml/u.exec(
          line
        );
      if (call && job.startsWith('build-')) callers.set(call[1], job.slice(6));
    }
  }
  for (const [workflow, scope] of Object.entries(RELEASE_TAG_TRUST)) {
    if (callers.has(workflow))
      assert.equal(scope, callers.get(workflow), workflow);
  }
  assert.equal(callers.get('infrastructure'), 'admin');
});
