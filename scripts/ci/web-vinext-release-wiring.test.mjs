// main() runs only in a hosted Actions job, so this pins structurally that an
// independent release receives the claim recheck, the fresh source check and the
// tooling check. An equivalent rewrite fails here and needs this test updated.
// The provider and pin tests cover what each check decides.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'acorn';

const SOURCE = readFileSync(
  new URL('./web-vinext-hosted-publish.mjs', import.meta.url),
  'utf8'
);
const CLAIM = 'options.independent ? () => assertClaim(env) : undefined';
const PINS =
  'options.independent ? (writes) => startPins(plan, options.directory, env, writes, provider) : undefined';
const TOOLING =
  'if (options.independent) { assertTooling(plan.build, env.VINEXT_WORKFLOW_SHA); for (const target of plan.targets) { assert.deepEqual(target.seal.build, plan.build, ' +
  "'Seal identity changed'); assert.equal(target.seal.build.sourceSha, plan.sha); } }";

function wiringFindings(source) {
  const program = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
  });
  const text = (node) =>
    node && source.slice(node.start, node.end).replace(/\s+/gu, ' ');
  // Top-level statements only: a check inside a nested branch does not count.
  const body = program.body.find((node) => node.id?.name === 'main').body.body;
  const property = (call, key) => {
    const options = call?.arguments.at(-1);
    const found = options?.properties?.filter((prop) => prop.key?.name === key);
    const plain = options?.properties?.every(
      (prop) => prop.type === 'Property'
    );
    return plain && found.length === 1 ? text(found[0].value) : undefined;
  };
  const provider = body.findIndex(
    (node) => node.declarations?.[0].id.name === 'provider'
  );
  const publish = body.findIndex(
    (node) => node.argument?.callee?.name === 'publishFamilies'
  );
  const tooling = body.findIndex((node) => text(node) === TOOLING);
  const findings = [];
  if (property(body[provider]?.declarations[0].init, 'checkClaim') !== CLAIM)
    findings.push('claim');
  if (property(body[publish]?.argument, 'pinWrites') !== PINS)
    findings.push('pins');
  // Tests replace this provider option; the publisher must never name it.
  if (/\bassertRef\b/u.test(source)) findings.push('branch');
  if (tooling < 0 || tooling > provider || provider > publish)
    findings.push('tooling');
  return findings;
}

test('an independent release receives the claim, source, branch and tooling checks', () => {
  assert.deepEqual(wiringFindings(SOURCE), []);
});

for (const [name, pattern, to, finding] of [
  ['a dropped claim recheck', /\n {4}checkClaim: [^\n]+/u, '', 'claim'],
  [
    'a claim recheck that does nothing',
    /=> assertClaim\(env\)/u,
    '=> {}',
    'claim',
  ],
  [
    'a dropped source check',
    /\n {4}pinWrites: [\s\S]+?: undefined,/u,
    '',
    'pins',
  ],
  ['an overriding spread', /\n {4}pinWrites: /u, '\n    ...{},$&', 'pins'],
  [
    'a replaced branch check',
    /\n {4}pinBranch,/u,
    '$& assertRef: () => {},',
    'branch',
  ],
  ['a dropped tooling check', /\n {4}assertTooling\([^\n]+/u, '', 'tooling'],
])
  test(`the release wiring check catches ${name}`, () => {
    const mutated = SOURCE.replace(pattern, to);
    assert.notEqual(mutated, SOURCE, 'mutation site must exist');
    assert.deepEqual(wiringFindings(mutated), [finding]);
  });
