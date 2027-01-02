import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) =>
  readFileSync(
    new URL(
      `../../.github/workflows/desktop-stable-${name}.yaml`,
      import.meta.url
    ),
    'utf8'
  );
const signing = read('one-off');
const repeat = read('recheck');
const job = (file, name) =>
  file
    .split(`\n  ${name}:\n`)[1]
    .split(/^  (?:[a-z]+:|# )/mu)[0]
    .trimEnd();

test('only the reviewed differences are allowed in the complete trial jobs', () => {
  for (const name of ['upgrade', 'idle']) {
    let expected = job(signing, name)
      .replace(
        'admit, approve, build, confirm, sign, permit',
        'admit, approve, permit'
      )
      .replaceAll('RELEASE_ONE_OFF', 'RELEASE_RECHECK')
      .replaceAll('one-off.mjs', 'recheck.mjs')
      .replaceAll('needs.sign.outputs.', 'needs.approve.outputs.');
    for (const part of ['release', 'successor']) {
      expected = expected.replace(
        '          name: stable-candidate-' + part + '-${{ github.run_id }}',
        [
          '          github-token: ${{ github.token }}',
          '          run-id: ${{ inputs.signing_run }}',
          '          artifact-ids: ${{ needs.approve.outputs.' +
            part +
            '_id }}',
          '          merge-multiple: true',
        ].join('\n')
      );
    }
    if (name === 'idle')
      expected = expected
        .replace(
          '    steps:',
          [
            '    outputs:',
            '      draft: ${{ steps.trial.outputs.draft }}',
            '      answer: ${{ steps.trial.outputs.answer }}',
            '      clean: ${{ steps.trial.outputs.clean }}',
            '      deleted: ${{ steps.trial.outputs.deleted }}',
            '    steps:',
          ].join('\n')
        )
        .replace(
          'with synthetic data\n',
          'with synthetic data\n        id: trial\n'
        )
        .replace(
          'Why a case failed is only in there. The log says no more than its name.',
          'Only fixed accessibility diagnostics may reach the log.'
        );
    assert.equal(job(repeat, name), expected);
  }
});

test('only a protected first dispatch can reach the two opening steps per matrix', () => {
  const [head, body] = repeat.split('\njobs:\n');
  assert.deepEqual(
    head
      .split('\non:\n')[1]
      .split('\npermissions:')[0]
      .match(/^  \w+/gmu),
    ['  workflow_dispatch']
  );
  assert.deepEqual(
    [...head.matchAll(/^      (\w+):$/gmu)].map((m) => m[1]),
    ['expected_sha', 'source_sha', 'signing_run', 'approval_id', 'claim_id']
  );
  assert.deepEqual(
    [...body.matchAll(/^  (\w+):$/gmu)].map((m) => m[1]),
    ['admit', 'approve', 'permit', 'upgrade', 'idle', 'receipt']
  );
  assert.ok(
    job(repeat, 'admit').includes(
      job(signing, 'admit').split('      # Decides')[0]
    )
  );
  assert.match(
    job(repeat, 'admit'),
    /pinned-source\.mjs --app desktop --source "\$RELEASE_EXPECTED_SHA" --dispatch "\$GITHUB_SHA"/u
  );
  assert.equal(repeat.match(/secrets\./gu)?.length, 4);
  for (const step of repeat
    .split('\n      - ')
    .filter((one) => one.includes('secrets.'))) {
    assert.match(step, /^name: Open the (release files|private successor)\n/u);
    assert.match(step, /secrets\.STABLE_CHECK_AGE_KEY/u);
  }
  for (const name of ['admit', 'approve', 'permit', 'receipt'])
    assert.doesNotMatch(
      job(repeat, name),
      /path: tools|node tools\/|ref: |secrets\./u
    );
  for (const [, action] of repeat.matchAll(/uses: (\S+)/gu))
    assert.match(action, /^actions\/[\w-]+@[a-f0-9]{40}$/u);
  assert.doesNotMatch(
    repeat,
    /desktop-beta|sign\.mjs|make\.mjs|desktop-publish\//u
  );
});

test('publication downloads the receipt from the selected run and the app from the signing run', () => {
  const publish = read('publish');
  assert.match(
    publish,
    /run-id: \$\{\{ inputs\.checked_run \|\| inputs\.origin_run \}\}\n +name: stable-receipt-\$\{\{ inputs\.checked_run \|\| inputs\.origin_run \}\}/u
  );
  assert.match(
    publish,
    /run-id: \$\{\{ inputs\.origin_run \}\}\n +name: stable-candidate-release-\$\{\{ inputs\.origin_run \}\}/u
  );
});

test('the repeat has only read permissions and ends at the receipt', () => {
  const permissions = [
    ...repeat.matchAll(/^( *)permissions:([^\n]*(?:\n\1  [^\n]+)*)/gmu),
  ].map(([, , block]) =>
    block
      .trim()
      .split('\n')
      .map((line) => line.trim())
  );
  assert.deepEqual(permissions, [
    ['contents: read'],
    ...Array.from({ length: 6 }, () => ['contents: read', 'actions: read']),
  ]);
  assert.doesNotMatch(
    repeat,
    /\bwrite-all\b|:\s*write\b|\bDELETE\b|delete-artifact|cleanup\.mjs/u
  );
  assert.ok(
    repeat
      .trimEnd()
      .endsWith('node main/scripts/desktop-stable/recheck.mjs finish')
  );
});
