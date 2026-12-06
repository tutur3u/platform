// Research's manual publication window fails closed: after its date, or with
// an unreadable clock, the fleet entry and the publication policy hold
// Research, and the only publisher is a workflow_dispatch run.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  RESEARCH_MANUAL_PUBLICATION_UNTIL,
  RESEARCH_WINDOW_ENDED,
  researchFleetEntry,
  researchPublicationOpen,
} from './research-publication-window.mjs';

const root = new URL('../../', import.meta.url);
const OPEN = ['2026-12-06T09:00:00+07:00', '2026-12-20T23:59:59.999+07:00'];
const CLOSED = ['2026-12-21T00:00:00+07:00', '2027-01-01T00:00:00Z'];

/** tuturuuu.ci.ts's Research policy record at each injected instant. */
function policyAt(instants) {
  const out = execFileSync(
    'bun',
    [
      '--eval',
      `import { RESEARCH_MANUAL_PUBLICATION_UNTIL, productionPublicationPolicy, researchPublicationPolicy } from './tuturuuu.ci.ts';
       console.log(JSON.stringify({
         until: RESEARCH_MANUAL_PUBLICATION_UNTIL,
         exported: productionPublicationPolicy.research,
         current: researchPublicationPolicy(new Date()),
         records: ${JSON.stringify(instants)}.map((at) =>
           researchPublicationPolicy(at === null ? new Date(Number.NaN) : new Date(at))),
       }));`,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return JSON.parse(out.trim().split('\n').at(-1));
}

test('the window is open through the end of its date and closed after', () => {
  assert.equal(RESEARCH_MANUAL_PUBLICATION_UNTIL, '2026-12-20');
  for (const at of OPEN)
    assert.equal(researchPublicationOpen(new Date(at)), true, at);
  for (const at of CLOSED)
    assert.equal(researchPublicationOpen(new Date(at)), false, at);
  assert.equal(researchPublicationOpen(new Date(Number.NaN)), false);
  assert.equal(researchPublicationOpen('2026-12-06'), false);
});

test('the fleet entry is manual inside the window and held after it', () => {
  assert.deepEqual(researchFleetEntry(new Date(OPEN[0])), {
    class: 'manual',
    slice: 'Research routing on (serving-worker republication)',
    until: '2026-12-20',
    identity: null,
    workflow: 'research-cloudflare.yaml',
  });
  for (const at of [...CLOSED, Number.NaN])
    assert.deepEqual(researchFleetEntry(new Date(at)), {
      class: 'held',
      reason: RESEARCH_WINDOW_ENDED,
      owner: 'Security Desk',
    });
});

test('the publication policy uses the same date and holds Research after it', () => {
  const { until, records } = policyAt([...OPEN, ...CLOSED, null]);
  assert.equal(until, RESEARCH_MANUAL_PUBLICATION_UNTIL);
  assert.deepEqual(
    records.map((record) => record.state),
    ['admitted', 'admitted', 'held', 'held', 'held']
  );
  for (const record of records.slice(0, 2)) {
    assert.deepEqual(record.surfaces, ['frontend']);
    assert.match(record.reason, /^tuturuuu-research Worker only, /u);
    assert.match(
      record.reason,
      /research-cloudflare\.yaml workflow_dispatch at an exact main SHA/u
    );
  }
  for (const record of records.slice(2))
    assert.deepEqual(record, { state: 'held', reason: RESEARCH_WINDOW_ENDED });
});

/** productionPublicationPolicy.research as loaded with the clock frozen at `at`. */
function exportedPolicyAt(at) {
  const out = execFileSync(
    'bun',
    [
      '--eval',
      `const AT = Date.parse(${JSON.stringify(at)});
       const RealDate = Date;
       globalThis.Date = class extends RealDate {
         constructor(...args) { super(...(args.length ? args : [AT])); }
         static now() { return AT; }
       };
       const { productionPublicationPolicy } = await import('./tuturuuu.ci.ts');
       console.log(JSON.stringify(productionPublicationPolicy.research));`,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  return JSON.parse(out.trim().split('\n').at(-1));
}

test('the exported Research policy is the window function at the current clock', () => {
  const { exported, current } = policyAt([]);
  assert.deepEqual(exported, current);
  assert.equal(exported.state, researchPublicationOpen() ? 'admitted' : 'held');
  const { records } = policyAt([OPEN[1], CLOSED[0]]);
  assert.deepEqual(exportedPolicyAt(OPEN[1]), records[0]);
  assert.deepEqual(exportedPolicyAt(CLOSED[0]), records[1]);
  assert.equal(records[1].state, 'held');
});

test('the only Research publication trigger is workflow_dispatch', () => {
  const workflows = execFileSync('git', ['ls-files', '.github/workflows'], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((path) => /\.ya?ml$/u.test(path));
  const publishes = (text) =>
    /\bresearch\b/iu.test(text) &&
    /publish|deploy|versions upload|secret put/iu.test(text);
  for (const path of workflows) {
    const text = readFileSync(new URL(path, root), 'utf8');
    if (path.endsWith('/research-cloudflare.yaml')) {
      // Builds and seals only: no publish, upload or secret step.
      assert.doesNotMatch(
        text,
        /\b(?:versions upload|versions deploy|secret put|CLOUDFLARE_API_TOKEN)\b/u,
        path
      );
      continue;
    }
    if (!publishes(text)) continue;
    const on = /^on:\n((?:[ \t]+.*\n|\n)*)/mu.exec(text)?.[1] ?? '';
    const triggers = [...on.matchAll(/^ {2}([a-z_]+):/gmu)].map((m) => m[1]);
    assert.deepEqual(triggers, ['workflow_dispatch'], path);
  }
});
