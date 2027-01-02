import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { filesOf } from './cleanup.mjs';
import { CHECKS, UPGRADES } from './contract.mjs';

const workflow = readFileSync(
  new URL(
    '../../.github/workflows/desktop-stable-one-off.yaml',
    import.meta.url
  ),
  'utf8'
);
const [head, body] = workflow.split('\njobs:\n');
const jobs = Object.fromEntries(
  body
    .split(/^ {2}(?=[a-z]+:\n)/mu)
    .slice(1)
    .map((text) => [text.slice(0, text.indexOf(':')), text])
);
const steps = (job) => jobs[job].split('\n      - ').slice(1);
const at = (job, text) => {
  const index = steps(job).findIndex((step) => step.includes(text));
  assert.ok(index >= 0, `${job} has no step with ${text}`);
  return index;
};

const GATE = 'node main/scripts/desktop-stable/one-off.mjs';

test('it starts by hand only, with exactly the agreed inputs', () => {
  const on = head.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  const names = [...on.matchAll(/^ {6}(\w+):\n/gmu)].map(([, name]) => name);
  assert.deepEqual(names, [
    'expected_sha',
    'source_sha',
    'version',
    'build',
    'approval_id',
    'claim_id',
  ]);
  assert.equal(on.match(/required: true/gu).length, names.length);
  assert.doesNotMatch(on, /default:/u);
  // `titleOf` in one-off.mjs compares this name with the request.
  assert.match(
    head,
    /^run-name: stable-one-off \$\{\{ inputs\.version \}\} \$\{\{ inputs\.build \}\} \$\{\{ inputs\.claim_id \}\} \$\{\{ inputs\.source_sha \}\}$/mu
  );
  assert.match(head, /cancel-in-progress: false/u);
});

test('only the first try on protected main gets anywhere', () => {
  assert.deepEqual(Object.keys(jobs), [
    'admit',
    'approve',
    'build',
    'confirm',
    'sign',
    'permit',
    'upgrade',
    'idle',
    'receipt',
    'forget',
  ]);
  const conditions = [
    "github.repository == 'tutur3u/platform'",
    "github.event_name == 'workflow_dispatch'",
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    'github.run_attempt == 1',
  ].join(' && ');
  // A skipped first job would leave a run that nobody notices.
  assert.doesNotMatch(jobs.admit, /^ {4}if:/mu);
  assert.ok(steps('admit')[0].includes(conditions));
  for (const name of ['actor', 'triggering_actor'])
    assert.ok(steps('admit')[0].includes(`github.${name} == 'vhpx'`));
  const parts = [
    'approve',
    'build',
    'confirm',
    'sign',
    'permit',
    'upgrade',
    'idle',
  ];
  for (const name of parts) {
    assert.ok(jobs[name].includes(`\n    if: ${conditions}\n`), name);
    assert.match(jobs[name], /^ {4}needs: (?:admit|\[admit, approve.*\])$/mu);
  }
  assert.match(jobs.receipt, /^ {4}if: always\(\)$/mu);
  // The two trials run in parallel. Both must finish before the receipt.
  const order = Object.keys(jobs);
  for (const [index, name] of order.entries())
    if (index > 1)
      assert.ok(
        jobs[name].includes(
          `\n    needs: [${order.slice(0, name === 'idle' ? index - 1 : index).join(', ')}]\n`
        ),
        name
      );
  assert.deepEqual(order.slice(0, -2), CHECKS);
});

test('it writes nothing but the deletion and pins every action', () => {
  const writes = Object.keys(jobs).filter((job) =>
    /: write\b/u.test(jobs[job])
  );
  assert.deepEqual(writes, ['forget']);
  assert.equal(workflow.match(/: write\b/gu).length, 1);
  assert.match(
    jobs.forget,
    /^ {4}permissions:\n {6}contents: read\n {6}actions: write\n {4}steps:/mu
  );
  // The only job that may write runs one file of main and nothing chosen.
  assert.deepEqual(
    [...jobs.forget.matchAll(/node (\S+\.mjs)/gu)].map(([, path]) => path),
    ['main/scripts/desktop-stable/cleanup.mjs']
  );
  assert.doesNotMatch(jobs.forget, /path: tools|inputs\.|secrets\./u);
  assert.doesNotMatch(workflow, /write-all/u);
  assert.match(head, /^permissions:\n {2}contents: read\n\n/mu);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
  // What somebody typed in reaches a command only as a variable.
  for (const [, command] of workflow.matchAll(
    /^ {8}run: (?:\|\n)?((?:.*\n)(?: {10}.*\n)*)/gmu
  ))
    assert.doesNotMatch(command, /\$\{\{/u);
});

test('each secret has one place', () => {
  assert.doesNotMatch(
    workflow,
    /CANARY_ENGINE_URL|STABLE_ENGINE_URL|desktop-(?:canary\/ci-transport|stable\/transport)\.mjs engine/u
  );
  const download = steps('sign')[at('sign', 'secrets.NIGHTLY_ENGINE_URL')];
  assert.ok(
    download.includes('NIGHTLY_ENGINE_URL: ${{ secrets.NIGHTLY_ENGINE_URL }}')
  );
  assert.ok(
    download.includes(
      'run: node tools/scripts/desktop-nightly-release/transport.mjs engine'
    )
  );
  const places = Object.keys(jobs).flatMap((job) =>
    steps(job).flatMap((step) =>
      [...step.matchAll(/secrets\.(\w+)/gu)].map(
        ([, name]) => `${job}: ${name}`
      )
    )
  );
  assert.deepEqual(places, [
    'sign: NIGHTLY_ENGINE_URL',
    'sign: CANARY_SIGNING_AGE_KEY',
    'sign: MACOS_DEVELOPER_ID_PROFILE_B64',
    'sign: MACOS_CERTIFICATE_P12_B64',
    'sign: MACOS_CERTIFICATE_PASSWORD',
    'sign: APP_STORE_CONNECT_API_KEY_ID',
    'sign: APP_STORE_CONNECT_ISSUER_ID',
    'sign: APP_STORE_CONNECT_PRIVATE_KEY_P8_B64',
    // One for the release and one for its successor.
    'upgrade: STABLE_CHECK_AGE_KEY',
    'upgrade: STABLE_CHECK_AGE_KEY',
    'idle: STABLE_CHECK_AGE_KEY',
    'idle: STABLE_CHECK_AGE_KEY',
  ]);
  const environments = Object.entries(jobs).flatMap(([name, text]) => {
    const [, environment] = text.match(/^ {4}environment: (.+)$/mu) ?? [];
    return environment ? [`${name}: ${environment}`] : [];
  });
  assert.deepEqual(environments, [
    'approve: desktop-stable-approval',
    'confirm: desktop-stable-approval',
    'sign: desktop-beta',
    'permit: desktop-stable-approval',
    'upgrade: desktop-stable-check',
    'idle: desktop-stable-check',
    'receipt: desktop-stable-approval',
  ]);
});

test('the regular releases and their switches are not used', () => {
  assert.doesNotMatch(
    workflow,
    /admission\.mjs|DESKTOP_STABLE_ENABLED|vars\.RELEASE_APPROVAL\b/u
  );
  // Read live where it is kept, and nowhere else.
  for (const [name, text] of Object.entries(jobs))
    assert.equal(
      text.includes('vars.RELEASE_ONE_OFF '),
      text.includes('environment: desktop-stable-approval\n'),
      name
    );
});

test('the gate comes from main, and only then the tools it accepted', () => {
  assert.equal(
    workflow.split('one-off.mjs ').length,
    workflow.split(GATE).length
  );
  for (const job of Object.keys(jobs))
    for (const step of steps(job).filter((one) => one.includes('path: main')))
      assert.doesNotMatch(step, /ref:/u, job);
  for (const job of ['admit', 'approve', 'confirm', 'permit', 'forget'])
    assert.doesNotMatch(jobs[job], /path: tools|inputs\.expected_sha/u);
  for (const [job, word] of [
    ['sign', 'recheck make'],
    ['upgrade', 'recheck try'],
    ['idle', 'recheck try'],
    // A run that nobody accepted ends here, before its own files are read.
    ['receipt', 'finish'],
  ])
    assert.ok(at(job, `${GATE} ${word}`) < at(job, 'path: tools'), job);
  for (const [, path] of workflow.matchAll(/node (?:--test )?(\S+\.mjs)/gu))
    assert.match(
      path,
      /^(?:main\/scripts\/desktop-stable\/(?:one-off|cleanup|pinned-source)\.mjs$|tools\/scripts\/|"\$GITHUB_WORKSPACE\/tools\/scripts\/desktop-stable\/(?:news|licences)\.mjs$)/u
    );
});

test('the gates of both commits are read twice', () => {
  const pins = `          for commit in "$RELEASE_SOURCE_SHA" "$RELEASE_EXPECTED_SHA"; do
            node main/scripts/desktop-stable/pinned-source.mjs --app desktop --source "$commit" --dispatch "$GITHUB_SHA"
          done
`;
  assert.equal(workflow.split(pins).length, 3);
  assert.ok(steps('admit').some((step) => step.includes(pins)));
  assert.equal(at('sign', pins) + 1, at('sign', 'sign.mjs sign'));
  // This desktop-only workflow needs no server deployment access.
  for (const [job, text] of Object.entries(jobs))
    assert.equal(text.includes('      deployments: read\n'), false, job);
});

test('the signing and the sealing end at their limit', () => {
  assert.ok(at('admit', `${GATE} admit`) > 0);
  at('approve', `${GATE} approve`);
  at('confirm', `${GATE} recheck make`);
  at('permit', `${GATE} recheck try`);
  const checks = steps('sign').flatMap((step, index) =>
    step.includes(`${GATE} recheck make`) ? [index] : []
  );
  const first = steps('sign').findIndex((step) => step.includes('secrets.'));
  const signing = at('sign', 'sign.mjs sign');
  assert.equal(checks.length, 4);
  assert.ok(checks[0] < first);
  assert.deepEqual(checks.slice(1, 3), [signing - 1, signing + 1]);
  // What is finished too late is not even encrypted, and what arrives too
  // late fails the job, so that no later one opens it.
  assert.ok(
    at('sign', 'transport.mjs try-locks') < at('sign', 'transport.mjs engine')
  );
  const seal = at('sign', 'transport.mjs seal');
  assert.equal(seal, signing + 2);
  assert.equal(at('sign', 'upload-artifact@'), seal + 1);
  assert.equal(checks[3], seal + 2);
  assert.equal(checks[3], steps('sign').length - 1);
  for (const index of [signing, seal])
    assert.ok(steps('sign')[index].includes(`run: ${GATE} run make -- node `));
  for (const index of checks)
    assert.ok(
      steps('sign')[index].includes('needs.approve.outputs.text'),
      'The approval is not read again'
    );
  // Nothing from a package runs where a signing secret is.
  assert.doesNotMatch(jobs.sign, /bun |npm |npx |electron-builder/u);
});

test('the checks and the receipt end at theirs', () => {
  const tried = steps('upgrade').filter((step) =>
    /use\.mjs|transport\.mjs open-/u.test(step)
  );
  assert.equal(tried.length, 6);
  for (const step of tried) {
    assert.ok(step.includes(`run: ${GATE} run try -- node `), step);
    assert.ok(step.includes('needs.approve.outputs.text'), step);
  }
  const first = steps('upgrade').findIndex((step) => step.includes('secrets.'));
  assert.ok(at('upgrade', `${GATE} recheck try`) < first);
  assert.ok(steps('upgrade').at(-1).includes(`${GATE} recheck try`));
  assert.ok(steps('receipt').at(-1).includes(`${GATE} finish`));
  assert.equal(jobs.receipt.split(`${GATE} finish`).length, 3);
  // Only the deletion has no limit, because it has to happen in any case.
  assert.ok(!jobs.forget.includes('one-off.mjs'));
  // The sealed file and what is in it are both the ones of the signing job.
  for (const part of ['release', 'successor'])
    for (const kind of ['tar', 'sealed'])
      assert.ok(
        jobs.upgrade.includes(`needs.sign.outputs.${part}_${kind} }}`),
        `${part} ${kind}`
      );
});

test('an app leaves a Mac only encrypted', () => {
  const uploads = Object.keys(jobs).flatMap((job) =>
    steps(job)
      .filter((step) => step.includes('upload-artifact@'))
      .map((step) => step.match(/^ {10}path: (.+)$/mu)[1])
  );
  assert.deepEqual(uploads, [
    'unsigned.age',
    '${{ runner.temp }}/sealed/',
    '${{ runner.temp }}/pictures.age',
    '${{ runner.temp }}/pictures.age',
    'stable-receipt.json',
  ]);
  assert.doesNotMatch(
    workflow,
    /gh release|rclone|aws s3|curl[^\n]*(?:-T|--upload-file)/u
  );
});

test('the private successor is made once, checked and never kept for long', () => {
  for (const job of ['build', 'sign'])
    assert.match(jobs[job], /^ {8}part: \[release, successor\]$/mu);
  // Both files of it have exactly these names.
  for (const [job, kind] of [
    ['build', 'unsigned'],
    ['sign', 'candidate'],
  ])
    assert.ok(
      jobs[job].includes(
        `          name: stable-${kind}-\${{ matrix.part }}-\${{ github.run_id }}\n`
      ),
      job
    );
  assert.ok(
    jobs.sign.includes(
      "retention-days: ${{ matrix.part == 'release' && 14 || 2 }}"
    )
  );
  const [, condition] = jobs.forget.match(/^ {4}if: (.+)$/mu);
  for (const part of [
    'always()',
    "github.ref == 'refs/heads/main'",
    'github.ref_protected',
    "needs.admit.result == 'success'",
    "needs.approve.result == 'success'",
    "needs.build.result != 'skipped'",
  ])
    assert.ok(condition.split(' && ').includes(part), part);
  // It knows every file by name and hears the number of each private one.
  const names = Object.keys(filesOf('${{ github.run_id }}'));
  const made = [
    ...['release', 'successor'].flatMap((part) => [
      `stable-unsigned-${part}`,
      `stable-candidate-${part}`,
    ]),
    ...UPGRADES.map((from) => `stable-pictures-${from}`),
    ...['draft', 'answer', 'clean', 'deleted'].map(
      (one) => `stable-pictures-idle-${one}`
    ),
    'stable-receipt',
  ].map((name) => `${name}-\${{ github.run_id }}`);
  assert.deepEqual([...names].sort(), made.sort());
  for (const name of names.filter((one) => !one.includes('pictures')))
    assert.ok(jobs.forget.includes(`"${name}":"\${{ needs.`), name);
  for (const job of ['build', 'sign'])
    for (const part of ['release', 'successor'])
      assert.ok(
        jobs[job].includes(
          `${part}_id: \${{ matrix.part == '${part}' && steps.keep.outputs.artifact-id || '' }}`
        ),
        `${job} ${part}`
      );
  for (const step of steps('upgrade').filter((one) => /successor/u.test(one)))
    assert.match(step, /^ {8}if: matrix\.from == '1\.1\.2'$/mu);
});

test('each older version is replaced on a Mac of its own', () => {
  const all = [
    ...['1.0.0', '1.0.3', '1.1.0', '1.1.1', '1.1.2'],
    ...['1.1.1-restart', '1.1.1-quit', '1.1.1-idle', '1.1.1-reopen'],
  ];
  assert.deepEqual(UPGRADES, all);
  const list = all.map((from) => `'${from}'`).join(', ');
  assert.ok(jobs.upgrade.includes(`\n        from: [${list}]\n`));
  // These have no start without a network and no way back of their own.
  for (const text of ['use.mjs offline', 'use.mjs back'])
    assert.match(
      steps('upgrade')[at('upgrade', text)],
      /^ {8}if: .*!contains\(matrix\.from, '-'\)/mu
    );
  assert.match(jobs.upgrade, /^ {6}fail-fast: false$/mu);
  const order = [
    'use.mjs check',
    'use.mjs upgrade',
    'address.mjs down',
    'use.mjs offline',
    'end.mjs network',
    'use.mjs back',
    'transport.mjs pictures',
  ].map((text) => at('upgrade', text));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
    'The steps are in another order'
  );
  for (const index of [order[2], order[4]])
    assert.match(steps('upgrade')[index], /^ {8}if: always\(\)$/mu);
});

test('fresh Macs check both signed files before each idle case', () => {
  assert.match(jobs.idle, /^ {4}runs-on: macos-26$/mu);
  assert.match(jobs.idle, /^ {6}fail-fast: false$/mu);
  assert.match(
    jobs.idle,
    /^ {8}scenario: \[draft, answer, clean, deleted\]$/mu
  );
  assert.match(jobs.idle, /^ {6}UPDATE_FROM: '1\.1\.2'$/mu);
  assert.ok(jobs.idle.includes('IDLE_CASE: ${{ matrix.scenario }}'));
  assert.doesNotMatch(
    jobs.idle,
    /run-id:|github-token:|continue-on-error|make\.mjs|sign\.mjs/u
  );
  const all = steps('idle');
  const downloads = all.filter((step) => step.includes('download-artifact@'));
  assert.equal(downloads.length, 2);
  for (const [index, part] of ['release', 'successor'].entries()) {
    assert.ok(
      downloads[index].includes(
        `name: stable-candidate-${part}-\${{ github.run_id }}\n`
      )
    );
    const open = all[at('idle', `transport.mjs open-${part}`)];
    assert.ok(open.includes('secrets.STABLE_CHECK_AGE_KEY'));
    for (const kind of ['tar', 'sealed']) {
      const key = `${part}_${kind}`;
      assert.ok(
        open.includes(
          `${key.toUpperCase()}_SHA256: \${{ needs.sign.outputs.${key} }}`
        )
      );
    }
  }
  const trial = 'tools/scripts/desktop-idle/trial.mjs';
  const commands = [
    'tools/scripts/desktop-stable/transport.mjs open-release',
    'tools/scripts/desktop-stable/transport.mjs open-successor',
    'tools/scripts/desktop-stable/use.mjs check',
    trial,
  ];
  let previous = at('idle', 'path: tools');
  for (const command of commands) {
    const index = at('idle', `run: ${GATE} run try -- node ${command}`);
    assert.ok(index > previous);
    assert.ok(all[index].includes('needs.approve.outputs.text'));
    assert.doesNotMatch(all[index], /^ {8}if:/mu);
    previous = index;
  }
  assert.ok(at('idle', 'open.mjs hands') < at('idle', 'use.mjs check'));
  for (const command of [
    'tools/scripts/desktop-stable/address.mjs down',
    'end.mjs network',
    'tools/scripts/desktop-stable/transport.mjs pictures',
    'tools/scripts/desktop-idle/remove.mjs',
  ]) {
    const index = at('idle', command);
    assert.ok(index > previous);
    assert.match(all[index], /^ {8}if: always\(\)$/mu);
    previous = index;
  }
  assert.ok(all.at(-1).includes(`${GATE} recheck try`));
});

test('failed or skipped idle cases block the receipt and still reach cleanup', () => {
  for (const job of ['receipt', 'forget'])
    assert.ok(jobs[job].includes('"idle":"${{ needs.idle.result }}"'));
  const check = at('receipt', 'test "$IDLE_RESULT" = success');
  assert.ok(check < at('receipt', `${GATE} finish`));
  const step = steps('receipt')[check];
  assert.ok(step.includes('IDLE_RESULT: ${{ needs.idle.result }}'));
  assert.doesNotMatch(step, /continue-on-error|^ {8}if:/mu);
  assert.doesNotMatch(jobs.forget, /^ {4}if: .*needs\.idle/mu);
});
