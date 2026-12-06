// Research routing has two switches that must agree: the gateway var that lets
// the /research mount reach the Research Worker, and Web's committed constant
// that turns on the research.tuturuuu.com and /<locale>/<ws>/research 308s.
// Both stay off in the committed config until the routing-on change.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readCommittedConfig } from '../active-app-mounts.mjs';

const WEB_SWITCH = new URL(
  '../../apps/web/src/lib/research-routing.ts',
  import.meta.url
);

test('the gateway Research routing switch is off in the committed config', () => {
  for (const active of [false, true]) {
    const vars = readCommittedConfig(active).vars ?? {};
    assert.equal(vars.RESEARCH_ROUTING_ENABLED ?? 'false', 'false');
  }
});

test("Web's Research routing switch is off", () => {
  assert.match(
    readFileSync(WEB_SWITCH, 'utf8'),
    /^export const RESEARCH_ROUTING_ENABLED: boolean = false;$/mu
  );
});
