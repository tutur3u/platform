/** Contracts for the serving Worker workflow and its protected publisher. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { SERVING_WORKERS } from './serving-workers-apps.mjs';
import {
  GUARDED_PUBLISH_WORST_MS,
  PUBLISH_FLOOR_MS,
  PUBLISH_MARGIN_MS,
} from './serving-workers-deadline.mjs';

const read = (name) =>
  readFileSync(
    new URL(`../../.github/workflows/${name}`, import.meta.url),
    'utf8'
  );

/** A workflow's jobs as { name: text of the job's block }. */
function jobs(workflow) {
  const body = workflow.slice(
    workflow.indexOf('\njobs:\n') + '\njobs:\n'.length
  );
  const blocks = {};
  let name;
  for (const line of body.split('\n')) {
    const start = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (start) {
      name = start[1];
      blocks[name] = '';
    } else if (name) blocks[name] += `${line}\n`;
  }
  return blocks;
}

const TOKEN = 'SERVING_WORKERS_CLOUDFLARE_API_TOKEN';
const production = read('serving-workers-production.yaml');
const caller = jobs(production);
const publisher = read('serving-worker-publish.yaml');
const publishJob = jobs(publisher).publish;

test('only the protected provider step receives the named release token', () => {
  assert.match(publishJob, /^ {4}environment: cloudflare-release-production$/m);
  assert.deepEqual(
    [...production.matchAll(/secrets\.([A-Z_0-9]+)/g)].map((m) => m[1]),
    [TOKEN]
  );
  assert.deepEqual(
    [...publisher.matchAll(/secrets\.([A-Z_0-9]+)/g)].map((m) => m[1]),
    [TOKEN]
  );
  const publishStep = publishJob
    .split('      - name: Publish or rehearse the sealed Worker\n')[1]
    .split('      - name: ')[0];
  assert.ok(
    publishStep.includes(`CLOUDFLARE_API_TOKEN: \${{ secrets.${TOKEN} }}`)
  );
  assert.match(
    publishStep,
    /CLOUDFLARE_ACCOUNT_ID: \$\{\{ vars\.CLOUDFLARE_ACCOUNT_ID \}\}/u
  );
  assert.match(
    publishStep,
    /run: node scripts\/ci\/serving-workers\.mjs publish/u
  );
  assert.doesNotMatch(production + publisher, /^\s+secrets: inherit$/m);
});

test('qualified publishes wait in an app-scoped queue without replacing pending work', () => {
  assert.match(
    jobs(publisher).publish,
    /^ {4}concurrency:\n {6}group: serving-worker-publish-\$\{\{ inputs\.app \}\}\n {6}cancel-in-progress: false\n {6}queue: max$/m
  );
  assert.match(caller.publish, /^ {6}fail-fast: false$/m);
});

test('one publish matrix needs every build and hands the token over', () => {
  const publish = caller.publish;
  assert.ok(publish, 'publish exists');
  assert.match(
    publish,
    /^ {4}uses: \.\/\.github\/workflows\/serving-worker-publish\.yaml$/m
  );
  assert.ok(publisher.includes(`    secrets:\n      ${TOKEN}:\n`));
  assert.ok(
    publish.includes(`    secrets:\n      ${TOKEN}: \${{ secrets.${TOKEN} }}\n`)
  );
  assert.match(publish, /^ {6}id-token: write$/m);
  assert.ok(
    publish.includes(
      "build-ready: ${{ needs[format('build-{0}', matrix.app)].result == 'success' }}"
    )
  );
  assert.match(jobs(publisher).publish, /&& inputs\.build-ready/);
  assert.match(
    publish,
    /include: \$\{\{ fromJSON\(needs\.plan\.outputs\.matrix\) \}\}/
  );
  // Every leg waits for every build, so all legs pend on the release
  // environment together and one approval admits the round.
  const needs = /^ {4}needs: \[(.*)\]$/m.exec(publish)[1].split(/,\s*/);
  for (const app of Object.keys(SERVING_WORKERS)) {
    assert.ok(caller[`build-${app}`], `build-${app} exists`);
    assert.match(caller[`build-${app}`], /^ {6}actions: read$/m);
    assert.ok(needs.includes(`build-${app}`), `publish needs build-${app}`);
    assert.ok(!caller[`publish-${app}`], `no separate publish-${app} job`);
  }
});

test('planning waits for no approval and reads no secret', () => {
  assert.doesNotMatch(caller.plan, /environment:/);
  assert.doesNotMatch(caller.plan, /secrets\./);
  assert.match(caller.plan, /fleet-freshness\.mjs gate/);
  // Only full publish rounds are gated.
  assert.match(caller.plan, /\(inputs\.app \|\| 'all'\) == 'all'/);
});

test('only a full publish round names its summary fleet-summary', () => {
  assert.ok(
    caller['fleet-summary'].includes(
      "name: ${{ inputs.rehearse && 'fleet-summary-rehearse' || ((inputs.app || 'all') == 'all') && 'fleet-summary' || 'fleet-summary-partial' }}"
    )
  );
});

test('the fleet summary runs after publication with no environment or Cloudflare token', () => {
  const summary = caller['fleet-summary'];
  assert.match(summary, /^ {4}needs: \[plan, publish, build-roadmap,/m);
  assert.match(summary, /always\(\)/);
  assert.doesNotMatch(summary, /environment:/);
  assert.doesNotMatch(summary, /secrets/);
  assert.match(summary, /fleet-freshness\.mjs summary/);
  // The pipeline wait reads the Actions API with the run's own token.
  assert.match(summary, /GITHUB_TOKEN: \$\{\{ github\.token \}\}/);
  const timeout = Number(/timeout-minutes: (\d+)/.exec(summary)[1]);
  assert.ok(timeout >= 25, 'room for the 10-minute wait plus probes');
});

test('the dispatch app choices are exactly the serving apps', () => {
  const options = /options: \[all, (.*)\]/.exec(
    read('serving-workers-production.yaml')
  )[1];
  assert.deepEqual(
    options.split(', ').sort(),
    Object.keys(SERVING_WORKERS).sort()
  );
});

test('partial rounds and rehearsals are named so the gate skips their jobs', () => {
  assert.match(
    production,
    /^run-name: .*inputs\.rehearse && format\('Serving Workers Production \(partial rehearsal \{0\}\)', inputs\.app\).*format\('Serving Workers Production \(partial \{0\}\)', inputs\.app\)/m
  );
});

test('the rehearsal switch is opt-in and fenced at planning and execution', () => {
  for (const workflow of [production, publisher]) {
    assert.match(
      workflow,
      /^ {6}rehearse:\n {8}description: .+\n {8}type: boolean\n {8}default: false$/m
    );
  }
  for (const job of [caller.plan, publishJob]) {
    assert.match(job, /^ {4}if: .*github\.ref == 'refs\/heads\/production'/m);
    assert.ok(
      job.includes(
        "(!inputs.rehearse && vars.SERVING_WORKERS_PUBLICATION == 'enabled') || (inputs.rehearse && github.event_name == 'workflow_dispatch' && vars.SERVING_WORKERS_PUBLICATION == 'rehearse')"
      )
    );
  }
  assert.ok(
    caller.plan.includes(
      'if [[ "$REHEARSE" == true && ( "$ONLY" == all || -n "$SUPERSEDE" ) ]]'
    )
  );
  assert.match(caller.plan, /if: \$\{\{ !inputs\.rehearse && .* == 'all' \}\}/);
  assert.ok(
    caller.publish.includes('rehearse: ${{ inputs.rehearse || false }}')
  );
  for (const [job, env] of [
    [publishJob, 'SERVING_MODE'],
    [caller['fleet-summary'], 'FLEET_MODE'],
  ]) {
    assert.ok(
      job.includes(`${env}: \${{ inputs.rehearse && 'rehearse' || 'publish' }}`)
    );
  }
});

test('failure retains receipts and finalizes only a publication with the coordinator', () => {
  assert.match(
    publishJob,
    /name: Retain the publication and rollback receipt\n +if: always\(\)/
  );
  for (const phase of ['begin', 'check', 'finish']) {
    const condition = new RegExp(
      `if: ([^\\n]+)\\n +uses: \\.\\/\\.github\\/actions\\/deploy-coordinator\\n +with:\\n +phase: ${phase}\\b`
    ).exec(publishJob)?.[1];
    assert.match(condition, /!inputs\.rehearse/);
    if (phase === 'finish') {
      assert.match(condition, /^always\(\) &&/);
      assert.match(publishJob, /job-status: \$\{\{ job\.status \}\}/);
    }
  }
  assert.match(
    caller['fleet-summary'],
    /^ {4}if: \$\{\{ always\(\) && needs\.plan\.result == 'success' \}\}$/m
  );
});

test('a coordinator skip also skips reading the missing build artifact', () => {
  assert.match(
    publisher,
    /name: Record the artifact digest for the receipt\n +if: steps\.coordinator\.outcome == 'skipped' \|\| steps\.coordinator\.outputs\.publish == 'true'/
  );
});

test('the publish floor covers the guarded worst case plus its margin', () => {
  assert.equal(GUARDED_PUBLISH_WORST_MS, 3_318_000);
  assert.ok(PUBLISH_FLOOR_MS >= GUARDED_PUBLISH_WORST_MS + PUBLISH_MARGIN_MS);
});

/** Minutes the deploy coordinator may hold a job before it publishes. */
function coordinatorWait(job) {
  const begin =
    /uses: \.\/\.github\/actions\/deploy-coordinator\n +with:\n((?: {10}.*\n)*)/g;
  let wait = 0;
  for (const [, inputs] of job.matchAll(begin)) {
    if (!/phase: begin\b/.test(inputs)) continue;
    const bound = /max-wait-minutes: '?(\d+)'?/.exec(inputs)?.[1];
    // deploy-coordinator-client.mjs waits up to 60 minutes in production.
    wait = Math.max(wait, bound ? Number(bound) : 60);
  }
  return wait;
}

test('every job that publishes a serving Worker outlives the publish floor', () => {
  const publishCommand =
    /node scripts\/ci\/(serving-workers|satellite-workers-production)\.mjs publish\b/;
  const found = [];
  for (const name of readdirSync(
    new URL('../../.github/workflows/', import.meta.url)
  ).filter((file) => /\.ya?ml$/.test(file))) {
    for (const [job, block] of Object.entries(jobs(read(name)))) {
      if (!publishCommand.test(block)) continue;
      found.push(`${name}:${job}`);
      const minutes = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(block)?.[1]);
      const need = PUBLISH_FLOOR_MS / 60_000 + coordinatorWait(block);
      assert.ok(
        minutes >= need,
        `${name}:${job} allows ${minutes} min; a publish may need ${need.toFixed(1)}`
      );
    }
  }
  assert.deepEqual(found.sort(), [
    'satellite-workers-production.yaml:publish',
    'serving-worker-publish.yaml:publish',
  ]);
});
