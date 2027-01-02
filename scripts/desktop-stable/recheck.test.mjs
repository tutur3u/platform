import assert from 'node:assert/strict';
import { sourceTest as test } from './app-fixture.mjs';
import {
  ANSWER_FINDING,
  RULE,
  findingsOf,
} from '../desktop-idle/visibility.mjs';
import { digest, source } from '../desktop-publish/approval.mjs';
import {
  checkBuild,
  checkReceipt,
  readBuild,
} from '../desktop-publish/proof.mjs';
import { IDLE_CASES, RECHECK_LIMITS, RELEASE, SUCCESSOR } from './contract.mjs';
import { APP_TREE } from './release-source.mjs';
import { repeatReceipt } from './recheck-receipt.mjs';
import {
  assertOpening,
  decide,
  FIXED,
  outputsOf,
  RECHECKS,
  REPLACED,
} from './recheck.mjs';
import { assertSigned, RECHECK, SIGNING, TRIALS } from './signed-run.mjs';

const now = () => Date.parse('2027-01-04T07:00:00Z');
const tools = 'c'.repeat(40);
const head = 'd'.repeat(40);
const signing = {
  run: '10',
  dispatch_sha: 'a'.repeat(40),
  tools_sha: 'b'.repeat(40),
  claim_id: 'claim-original',
  approval_id: digest('sign'),
  files: {
    release: {
      id: '111',
      tar: digest('first'),
      sealed: digest('sealed first'),
    },
    successor: {
      id: '112',
      tar: digest('second'),
      sealed: digest('sealed second'),
    },
  },
};
const pin = digest(JSON.stringify([source, signing, APP_TREE]));
const approval = {
  schema: 1,
  kind: 'recheck',
  app: 'com.tuturuuu.desktop',
  architecture: 'arm64',
  ...RELEASE,
  successor: SUCCESSOR,
  chat_rule: RULE,
  source_sha: source,
  tools_sha: tools,
  claim_id: 'claim-second',
  sign: false,
  publish: false,
  signing,
  tools_changed: ['desktop-idle/trial.mjs'],
  failed: [TRIALS[0]],
  reason: 'The trial checked the wrong focus order.',
  earlier: [],
  reviews: ['one', 'two'].map((reviewer) => ({
    reviewer,
    source_sha: source,
    tools_sha: tools,
    result: 'yes',
  })),
  valid_from: '2027-01-04T06:00:00Z',
  until: RECHECK_LIMITS,
};
const green = Object.fromEntries(RECHECKS.map((name) => [name, 'success']));
const actor = { login: 'vhpx' };
const repository = { full_name: 'tutur3u/platform' };
const origin = {
  id: 10,
  path: SIGNING,
  run_attempt: 1,
  event: 'workflow_dispatch',
  head_sha: signing.dispatch_sha,
  head_branch: 'main',
  head_repository: repository,
  repository,
  actor,
  triggering_actor: actor,
  status: 'completed',
  conclusion: 'failure',
  display_title: `stable-one-off 1.1.2 10102 claim-original ${source}`,
};
const permit = 'Confirm the approval before the checks';
const receipt = 'Write the receipt';
const forget = 'Delete the private files';
const common = ['Admit this run', 'Find the approval'];
const made = [
  'Build without credentials (release)',
  'Build without credentials (successor)',
  'Confirm the approval before the signing',
  'Sign and notarize (release)',
  'Sign and notarize (successor)',
];
const report = (run, names) => ({
  total_count: names.length,
  jobs: names.map((name) => ({
    name,
    run_id: run.id,
    run_attempt: 1,
    head_sha: run.head_sha,
    status: 'completed',
    conclusion:
      run === origin && [TRIALS[0], receipt].includes(name)
        ? 'failure'
        : 'success',
    completed_at:
      run !== origin
        ? '2027-01-04T08:00:00Z'
        : name === made.at(-1)
          ? '2027-01-03T12:00:00Z'
          : '2027-01-03T11:00:00Z',
  })),
});
const publish = {
  dispatch_sha: signing.dispatch_sha,
  signing_sha: signing.tools_sha,
  signing_approval: signing.approval_id,
  signing_claim: signing.claim_id,
  checked_run: '20',
  licence: { run_id: signing.run },
};

function fixture(change = () => {}) {
  const value = structuredClone(approval);
  change(value);
  const { reviews, ...decision } = value;
  for (const review of reviews)
    review.decision_sha256 ??= digest(JSON.stringify(decision));
  const text = JSON.stringify(value);
  const env = {
    GITHUB_RUN_ID: '20',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_SHA: head,
    SIGNING_RUN: '10',
    RELEASE_CHANNEL: 'stable',
    RELEASE_VERSION: '1.1.2',
    RELEASE_BUILD: '10102',
    RELEASE_SOURCE_SHA: source,
    RELEASE_EXPECTED_SHA: tools,
    RELEASE_CLAIM_ID: 'claim-second',
    RELEASE_APPROVAL_ID: digest(text),
    RELEASE_RECHECK: text,
    JOB_RESULTS: JSON.stringify(green),
    ...Object.fromEntries(
      IDLE_CASES.map((one) => [`${one.toUpperCase()}_FINDINGS`, '[]'])
    ),
  };
  const own = {
    ...origin,
    id: 20,
    run_number: 1,
    path: RECHECK,
    head_sha: head,
    display_title: `stable-recheck 1.1.2 10102 claim-second ${tools} ${digest(text)} 10`,
    status: 'in_progress',
    conclusion: null,
  };
  const files = Object.entries(signing.files).map(([part, file]) => ({
    name: `stable-candidate-${part}-10`,
    id: Number(file.id),
    expired: false,
    workflow_run: { id: 10 },
    expires_at: '2027-01-05T11:59:00Z',
  }));
  const signed = report(origin, [
    ...common,
    ...made,
    permit,
    ...TRIALS,
    receipt,
    forget,
  ]);
  const jobs = report(own, [...common, permit, ...TRIALS, receipt]);
  const runs = [own];
  const tree = (sha) => ({
    truncated: false,
    tree: [...FIXED, 'desktop-idle/trial.mjs'].map((path) => ({
      path,
      type: 'blob',
      mode: '100644',
      sha: FIXED.includes(path) ? head : sha,
    })),
  });
  const newer = tree(tools);
  const answers = {
    'actions/runs/10': structuredClone(origin),
    'actions/runs/20': own,
    'actions/runs/10/jobs?per_page=100': signed,
    'actions/runs/20/jobs?per_page=100': jobs,
    ['git/trees/' + tools]: {
      tree: [{ path: 'scripts', type: 'tree', sha: 'new' }],
    },
    ['git/trees/' + signing.tools_sha]: {
      tree: [{ path: 'scripts', type: 'tree', sha: 'old' }],
    },
    'git/trees/new?recursive=1': newer,
    'git/trees/old?recursive=1': tree(signing.tools_sha),
  };
  const read = async (path) => {
    if (
      path === 'actions/workflows/desktop-stable-recheck.yaml/runs?per_page=100'
    )
      return { workflow_runs: runs, total_count: runs.length };
    if (path.endsWith('/deployment-branch-policies'))
      return { branch_policies: [{ name: 'main', type: 'branch' }] };
    if (path.startsWith('environments/'))
      return {
        name: path.split('/')[1],
        deployment_branch_policy: { custom_branch_policies: true },
      };
    if (path === 'actions/runs/10/artifacts?per_page=100')
      return { artifacts: files, total_count: files.length };
    assert.ok(Object.hasOwn(answers, path), path);
    return answers[path];
  };
  const website = async () => ({ status: 404 });
  const gate = (mode = 'approve', options = {}) =>
    decide(mode, env, { now, read, website, pin, ...options });
  return { env, own, signed, jobs, runs, files, newer, answers, read, gate };
}

test('the complete signing record and exact approval admit a fresh run', async () => {
  const { gate, env } = fixture();
  await gate('admit');
  const facts = await gate();
  assert.equal(facts.deadline, Date.parse('2027-01-05T11:59:00Z'));
  const out = outputsOf(env.RELEASE_RECHECK, facts);
  for (const part of ['release', 'successor'])
    for (const key of ['id', 'tar', 'sealed'])
      assert.equal(out[part + '_' + key], signing.files[part][key]);
  await gate('recheck', { limit: 'try' });
  await gate('finish');
  await assert.rejects(gate('approve', { pin: digest('different patch') }));
  for (const change of [
    (v) => {
      v.sign = true;
    },
    (v) => {
      v.publish = true;
    },
    (v) => {
      v.chat_rule = '';
    },
    (v) => {
      v.signing.run = '11';
    },
    (v) => {
      v.signing.tools_sha = head;
    },
    (v) => {
      v.signing.approval_id = digest('wrong');
    },
    (v) => {
      v.failed = [];
    },
    (v) => {
      v.reason = '';
    },
    (v) => {
      v.reviews[1].reviewer = 'ONE';
    },
    (v) => {
      v.reviews[1].decision_sha256 = digest('different decision');
    },
    (v) => {
      v.reviews[1].result = 'pending';
    },
    (v) => {
      v.tools_changed = [];
    },
  ])
    await assert.rejects(fixture(change).gate());
  for (const part of ['release', 'successor'])
    for (const key of ['tar', 'sealed', 'id'])
      await assert.rejects(
        fixture((v) => {
          v.signing.files[part][key] = key === 'id' ? '777' : digest('other');
        }).gate()
      );
});

test('only two named files of one signing run may differ, from one exact sum to another', async () => {
  assert.equal(REPLACED.run, '52996230036');
  const { files } = REPLACED;
  const allowed = { replaced: { run: signing.run, files } };
  const at = (f, sha, path) =>
    f.answers[`git/trees/${sha}?recursive=1`].tree.find(
      (one) => one.path === path
    );
  const put = (f, sha, path, sum) => {
    [at(f, sha, path).mode, at(f, sha, path).sha] = sum.split(' ');
  };
  const paths = Object.keys(files);
  assert.deepEqual(paths, [
    'desktop-canary/ci-pin.mjs',
    'desktop-canary/ci-transport.mjs',
  ]);
  const changed = (more = []) =>
    fixture((v) => {
      v.tools_changed = [...paths, ...more, 'desktop-idle/trial.mjs'].sort();
    });
  const replace = (f) => {
    for (const path of paths) {
      put(f, 'old', path, files[path][0]);
      put(f, 'new', path, files[path][1]);
    }
    return f;
  };
  await replace(changed()).gate('approve', allowed);
  // This signing run is another one than the exception names.
  await assert.rejects(replace(changed()).gate(), /may not change/u);
  // The approval has to name them.
  await assert.rejects(
    replace(fixture()).gate('approve', allowed),
    /Other scripts/u
  );
  for (const path of paths) {
    const [older, newer] = files[path];
    for (const [side, sum] of [
      ['old', `100644 ${head}`],
      ['new', `100644 ${head}`],
      ['new', newer.replace('100644', '100755')],
    ]) {
      const f = replace(changed());
      put(f, side, path, sum);
      await assert.rejects(f.gate('approve', allowed), /may not change/u);
    }
    const back = replace(changed());
    put(back, 'old', path, newer);
    put(back, 'new', path, older);
    await assert.rejects(back.gate('approve', allowed), /may not change/u);
  }
  for (const path of FIXED.filter((one) => !paths.includes(one))) {
    const f = replace(changed([path]));
    put(f, 'new', path, `100644 ${tools}`);
    await assert.rejects(f.gate('approve', allowed), /may not change/u);
  }
});

test('missing, cancelled, repeated or unrelated jobs never create a green receipt', async () => {
  for (const change of [
    (f) => {
      f.own.actor = { login: 'other' };
    },
    (f) => {
      f.own.run_attempt = 2;
    },
    (f) => {
      f.env.GITHUB_RUN_ATTEMPT = '2';
    },
    (f) => {
      f.env.RELEASE_RECHECK = '';
    },
    (f) => {
      f.signed.jobs.pop();
    },
    (f) => {
      f.jobs.jobs.splice(3, 1);
      f.jobs.total_count--;
    },
    (f) => {
      f.answers['actions/runs/10'].id = 11;
    },
    (f) => {
      f.files[0].workflow_run.id = 12;
    },
    (f) => {
      f.files[0].id++;
    },
    (f) => {
      f.files[1].expired = true;
    },
    (f) => {
      f.files.pop();
    },
    (f) => {
      f.newer.tree[0].sha = 'changed';
    },
    (f) => {
      f.newer.truncated = true;
    },
    (f) => {
      f.signed.jobs[3].run_attempt = 2;
    },
    (f) => {
      f.env.JOB_RESULTS = JSON.stringify({ ...green, permit: 'skipped' });
    },
  ]) {
    const f = fixture();
    change(f);
    await assert.rejects(f.gate('finish'));
  }
  for (const name of TRIALS) {
    const f = fixture();
    f.jobs.jobs.find((job) => job.name === name).conclusion = 'cancelled';
    await assert.rejects(f.gate('finish'));
  }
});

test('the earlier of the later signing plus 48 hours, artifact expiry and the approval controls the run', async () => {
  const f = fixture();
  const original = assertSigned(origin, f.signed, {
    id: '10',
    dispatch: signing.dispatch_sha,
    claim: signing.claim_id,
    ...RELEASE,
    source,
  });
  assert.equal(original.deadline, Date.parse('2027-01-05T12:00:00Z'));
  f.files[1].expires_at = '2027-01-05T10:59:59Z';
  await assert.rejects(f.gate());
  const late = fixture();
  for (const job of late.signed.jobs) job.completed_at = '2027-01-03T10:00:00Z';
  await assert.rejects(late.gate());
  for (const limit of ['try', 'close']) {
    const end = Date.parse(RECHECK_LIMITS[limit]);
    const gate = fixture().gate;
    await gate('recheck', { limit, now: () => end - 1 });
    await assert.rejects(gate('recheck', { limit, now: () => end }));
  }
  await assert.rejects(
    fixture().gate('approve', {
      now: () => Date.parse(RECHECK_LIMITS.try) - 1000,
    })
  );
  await assert.rejects(
    fixture((v) => {
      v.until.close = '2027-01-06T00:00:00Z';
    }).gate()
  );
  let calls = 0;
  await assert.rejects(
    fixture().gate('finish', {
      now: () => (++calls > 2 ? Date.parse(RECHECK_LIMITS.close) : now()),
    })
  );
});

function prior(f) {
  f.own.run_number = 2;
  f.runs.unshift({
    ...f.own,
    id: 19,
    run_number: 1,
    display_title: 'stable-recheck prior 10',
    status: 'completed',
    conclusion: 'failure',
  });
}
test('the last failure needs a named cause and every earlier run is recorded', async () => {
  const f = fixture();
  prior(f);
  await assert.rejects(f.gate());
  const earlier = [{ run: '19', conclusion: 'failure' }];
  const missing = fixture((v) => {
    v.earlier = earlier;
  });
  prior(missing);
  await assert.rejects(missing.gate());
  const good = fixture((v) => {
    v.earlier = earlier;
    v.reason = 'Run 19 lost a Mac after its last step.';
  });
  prior(good);
  const facts = await good.gate('finish');
  assert.deepEqual(
    repeatReceipt(good.env, facts).checked_again.earlier,
    earlier
  );
  good.runs[0].conclusion = 'success';
  await assert.rejects(good.gate());
});

test('a green repeat of an older version does not block this one', async () => {
  const f = fixture();
  prior(f);
  const [older] = f.runs;
  const title = (version) =>
    `stable-recheck ${version} claim-prior ${tools} ${digest('')} 9`;
  older.conclusion = 'success';
  older.display_title = title('1.1.0 10100');
  for (const mode of ['admit', 'approve', 'finish']) await f.gate(mode);
  older.display_title = title('1.1.2 10102');
  await assert.rejects(f.gate('admit'), /made already/u);
});

test('publishing reconstructs one signed app and one complete trial run', async () => {
  const f = fixture();
  f.env.CLEAN_FINDINGS = JSON.stringify(
    findingsOf([
      {
        label: 'Start on this Mac',
        role: 'AXButton',
        position: [1, 2, 3, 4],
        window: [0, 0, 640, 480],
        screen: [0, 0, 800, 600],
        sampled: [1, 2, 3, 4],
        chatHits: 5,
        overlap: false,
        visible: false,
      },
    ])
  );
  const received = repeatReceipt(f.env, await f.gate('finish'));
  f.own.status = 'completed';
  f.own.conclusion = 'success';
  const checked = await readBuild(publish, f.read);
  const verify = (receipt) => {
    const bytes = Buffer.from(JSON.stringify(receipt));
    return checkReceipt(
      bytes,
      {
        ...publish,
        licence: { ...publish.licence, receipt_sha256: digest(bytes) },
      },
      checked,
      pin
    );
  };
  assert.deepEqual(verify(received), received.sha256);
  assert.deepEqual(received.idle_findings.answer, [ANSWER_FINDING]);
  for (const answer of [
    [],
    [{ finding: 'Other result' }],
    [ANSWER_FINDING, ANSWER_FINDING],
  ]) {
    assert.throws(() =>
      verify({
        ...received,
        idle_findings: { ...received.idle_findings, answer },
      })
    );
  }
  assert.equal(received.run, '10');
  assert.equal(received.checked_again.run, '20');
  assert.throws(() =>
    verify({ ...received, checked_again: { ...checked, dispatch_sha: tools } })
  );
  assert.throws(() =>
    verify({
      ...received,
      sha256: { ...received.sha256, release_tar: digest('other') },
    })
  );
  assert.throws(() => verify({ ...received, idle_findings: {} }));
  assert.throws(() =>
    checkBuild(origin, f.signed, { ...publish, checked_run: '' })
  );
  for (const bad of [
    { id: 11 },
    { head_branch: 'other' },
    { run_attempt: 2 },
    { status: 'queued' },
    { display_title: 'other' },
    { conclusion: 'failure' },
  ])
    assert.throws(() =>
      checkBuild(origin, f.signed, publish, {
        run: { ...f.own, ...bad },
        jobs: f.jobs,
      })
    );
  for (const job of f.jobs.jobs) {
    job.conclusion = 'failure';
    await assert.rejects(readBuild(publish, f.read));
    job.conclusion = 'success';
  }
  for (const job of f.signed.jobs) {
    const before = job.conclusion;
    job.conclusion = job.name === receipt ? 'success' : 'skipped';
    await assert.rejects(readBuild(publish, f.read));
    job.conclusion = before;
  }
  const trial = f.signed.jobs.find((job) => job.name === TRIALS[0]);
  trial.conclusion = 'cancelled';
  await assert.rejects(readBuild(publish, f.read));
  trial.steps = [{ name: 'The checks ended in time', conclusion: 'success' }];
  await readBuild(publish, f.read);
  f.jobs.jobs.pop();
  f.jobs.total_count--;
  await assert.rejects(readBuild(publish, f.read));
});

test('finish checks both private downloads and both public lists without touching the signed pair', async () => {
  const f = fixture();
  const before = structuredClone(f.files);
  const urls = [];
  const website = async (url) => {
    urls.push(url);
    return { status: 404 };
  };
  const facts = await f.gate('finish', { website });
  const receipt = repeatReceipt(f.env, facts);
  for (const name of ['upgrade', 'idle']) {
    const JOB_RESULTS = JSON.stringify({ ...green, [name]: 'failure' });
    assert.throws(() => repeatReceipt({ ...f.env, JOB_RESULTS }, facts));
  }
  assert.throws(() =>
    repeatReceipt(
      {
        ...f.env,
        ANSWER_FINDINGS: JSON.stringify([ANSWER_FINDING]),
      },
      facts
    )
  );
  assert.equal(receipt.successor.deletion, 'GitHub artifact expiry');
  assert.deepEqual(receipt.signing_artifacts, {
    release: '111',
    successor: '112',
  });
  assert.deepEqual(
    urls.map((url) => url.split('/download/')[1]),
    [
      '1.1.99/Tuturuuu-macos-arm64.zip',
      '1.1.99/Tuturuuu-macos-arm64.dmg',
      'latest/releases.json',
      'native/releases.json',
    ]
  );
  for (const exposed of urls)
    await assert.rejects(
      f.gate('finish', {
        website: async (url) =>
          url === exposed ? { status: 200, text: '1.1.99' } : { status: 404 },
      }),
      /website/u
    );
  assert.deepEqual(f.files, before);
});

test('a retained receipt needs the exact checksum and a complete green repeat with no extra job', async () => {
  const f = fixture();
  const before = structuredClone(f.files);
  const receipt = repeatReceipt(f.env, await f.gate('finish'));
  const bytes = Buffer.from(JSON.stringify(receipt));
  const decision = {
    ...publish,
    licence: { ...publish.licence, receipt_sha256: digest(bytes) },
  };
  const verify = async (file) =>
    checkReceipt(file, decision, await readBuild(decision, f.read), pin);
  f.own.status = 'completed';
  f.own.conclusion = 'failure';
  await assert.rejects(verify(bytes));
  f.own.conclusion = 'success';
  assert.ok(!f.jobs.jobs.some((job) => job.name === forget));
  assert.deepEqual(await verify(bytes), receipt.sha256);
  await assert.rejects(verify(Buffer.concat([bytes, Buffer.from('\n')])));
  await assert.rejects(verify(bytes.subarray(0, -1)));
  for (const name of [forget, 'Another job']) {
    f.jobs.jobs.push({ ...f.jobs.jobs[0], name });
    f.jobs.total_count++;
    await assert.rejects(verify(bytes), /other jobs/u);
    f.jobs.jobs.pop();
    f.jobs.total_count--;
  }
  assert.deepEqual(f.files, before);
});

test('the opening command must receive exactly the approved sums for that part', () => {
  for (const part of ['release', 'successor']) {
    const command = [
      'node',
      'tools/scripts/desktop-stable/transport.mjs',
      'open-' + part,
    ];
    const env = { STABLE_CHECK_AGE_KEY: 'synthetic' };
    const prefix = part.toUpperCase();
    env[prefix + '_TAR_SHA256'] = signing.files[part].tar;
    env[prefix + '_SEALED_SHA256'] = signing.files[part].sealed;
    assertOpening(command, env, signing.files);
    assert.throws(() =>
      assertOpening(['node', 'other.mjs'], env, signing.files)
    );
    assert.throws(() =>
      assertOpening(['node', 'other.mjs', 'open-' + part], env, signing.files)
    );
    for (const suffix of ['_TAR_SHA256', '_SEALED_SHA256'])
      assert.throws(() =>
        assertOpening(
          command,
          { ...env, [prefix + suffix]: digest('wrong') },
          signing.files
        )
      );
  }
});
