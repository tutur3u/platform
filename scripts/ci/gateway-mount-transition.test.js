// Sibling transition tests for gateway mount admission. Uses SCANNER from
// cli-usage-ratchet.js so this file stays outside the CLI token ratchet while
// testing validateAllowlistTransition directly.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { SCANNER } = require('../check-changed/cli-usage-ratchet.js');
const {
  ADMISSION_SOURCE,
  UNSAFE_GATEWAY_CONFIG,
  datedMountRefProblems,
  gitCommitPatch,
  resolveGuardBase,
} = require('./gateway-mount-admission.js');

const ROOT = path.resolve(__dirname, '..', '..');
const {
  GATEWAY_MOUNT_CONFIG,
  admissionCommitProblems: exportedAdmissionCommitProblems,
  datedMountRefProblems: exportedDatedMountRefProblems,
  validateAllowlistTransition,
} = require(path.join(ROOT, SCANNER));

const DIGEST_PREV = 'a'.repeat(64);
const DIGEST_NEXT = 'b'.repeat(64);
const GAPS = {
  'pending-migration': {
    reason: 'Retained until the migration gap closes.',
  },
};
const PREVIOUS = {
  gaps: GAPS,
  files: {
    [GATEWAY_MOUNT_CONFIG]: {
      lines: 1,
      uses: 1,
      gap: 'pending-migration',
      digest: DIGEST_PREV,
      admitted: {
        decision: 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/ai',
        reason: 'Prior admitted mount.',
      },
    },
  },
};

function gatewayAllowlist(decision, digest = DIGEST_NEXT) {
  return {
    gaps: GAPS,
    files: {
      [GATEWAY_MOUNT_CONFIG]: {
        lines: 1,
        uses: 1,
        gap: 'pending-migration',
        digest,
        admitted: {
          decision,
          reason: 'Reviewed gateway mount admission.',
        },
      },
    },
  };
}

test('dated standing-rule refs bind to the exact single added app', () => {
  const storefrontRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/storefront';
  const researchRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206/research';

  // Exact single-app match passes.
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(storefrontRef), {
      mountsAdded: ['storefront'],
    }),
    []
  );
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(researchRef), {
      mountsAdded: ['research'],
    }),
    []
  );
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(storefrontRef), {
      mountsAdded: [],
    }),
    []
  );

  // Cross-app and unlisted-app reuse under a dated ref are refused.
  for (const [decision, mountsAdded, expected] of [
    [storefrontRef, ['research'], /admits only \/storefront, not \/research/u],
    [storefrontRef, ['unlisted'], /admits only \/storefront, not \/unlisted/u],
    [researchRef, ['unlisted'], /admits only \/research, not \/unlisted/u],
    [researchRef, ['forms'], /admits only \/research, not \/forms/u],
  ]) {
    const problems = validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(decision),
      { mountsAdded }
    );
    assert.ok(problems.length > 0, `${decision} ${mountsAdded.join(',')}`);
    assert.match(problems.join('\n'), expected);
  }

  // Adding two apps under a single dated ref is refused.
  for (const [decision, mountsAdded] of [
    [storefrontRef, ['storefront', 'forms']],
    [researchRef, ['research', 'storefront']],
    [storefrontRef, ['storefront', 'storefront']],
  ]) {
    const problems = validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(decision),
      { mountsAdded }
    );
    assert.ok(problems.length > 0, `${decision} ${mountsAdded.join(',')}`);
    assert.match(problems.join('\n'), /admits only one mount/u);
  }
});

test('datedMountRefProblems ignores the unsafe marker while unsafe keys stay refused', () => {
  const researchRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206/research';
  const storefrontRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/storefront';

  assert.deepEqual(
    datedMountRefProblems(GATEWAY_MOUNT_CONFIG, gatewayAllowlist(researchRef), [
      'research',
      UNSAFE_GATEWAY_CONFIG,
    ]),
    []
  );
  const matchingUnsafe = validateAllowlistTransition(
    PREVIOUS,
    gatewayAllowlist(researchRef),
    { mountsAdded: ['research', UNSAFE_GATEWAY_CONFIG] }
  );
  assert.equal(matchingUnsafe.length, 1);
  assert.match(matchingUnsafe[0], /__proto__, constructor and prototype/u);

  const mismatchedUnsafe = validateAllowlistTransition(
    PREVIOUS,
    gatewayAllowlist(storefrontRef),
    { mountsAdded: ['research', UNSAFE_GATEWAY_CONFIG] }
  );
  assert.match(mismatchedUnsafe.join('\n'), /__proto__, constructor/u);
  assert.match(
    mismatchedUnsafe.join('\n'),
    /admits only \/storefront, not \/research/u
  );
  assert.equal(typeof exportedAdmissionCommitProblems, 'function');
  assert.equal(exportedDatedMountRefProblems, datedMountRefProblems);
});

test('validateAllowlistTransition enforces commit-URL ancestry against the pre-change base', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-mount-trans-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, path.dirname(ADMISSION_SOURCE)), {
    recursive: true,
  });
  const git = (args, cwd = repo) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const commit = (body, msg) => {
    fs.writeFileSync(path.join(repo, ADMISSION_SOURCE), body);
    git(['add', '--', ADMISSION_SOURCE]);
    git(['commit', '-m', msg]);
    return git(['rev-parse', 'HEAD']);
  };
  git(['init', '-b', 'main']);
  const baseBody =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n});\n";
  const ruleBody =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']),\n});\n";

  const initial = commit(baseBody, 'chore: init');
  const landedRule = commit(ruleBody, 'chore: land research rule');
  const baseMain = commit(`${ruleBody}// tip\n`, 'chore: base main');

  git(['checkout', '-q', '-b', 'unmerged', initial]);
  const nonAncestorRule = commit(ruleBody, 'chore: unmerged rule');

  git(['checkout', '-q', '-b', 'change', baseMain]);
  const changeOnlyRule = commit(
    `${baseBody}  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']), // in change\n`,
    'chore: change-only rule'
  );

  const commitUrl = (sha) =>
    `https://github.com/tutur3u/platform/commit/${sha}`;
  const runWith = (sha, baseRef) =>
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(commitUrl(sha)), {
      mountsAdded: ['research'],
      baseRef,
      readCommitPatch: gitCommitPatch(repo, baseRef),
    });

  // Landed ancestor of baseMain passes.
  assert.deepEqual(runWith(landedRule, baseMain), []);
  // Non-ancestor (unmerged branch) and change-only (HEAD, not baseMain) fail.
  assert.match(
    runWith(nonAncestorRule, baseMain).join('\n'),
    /cannot read admission commit/u
  );
  assert.match(
    runWith(changeOnlyRule, baseMain).join('\n'),
    /cannot read admission commit/u
  );
  // Missing baseRef fails closed on default readCommitPatch too.
  assert.match(
    validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(commitUrl(landedRule)),
      { mountsAdded: ['research'] }
    ).join('\n'),
    /cannot read admission commit/u
  );
});

test('CI event wiring handles PR synchronize, release-please force-push, workflow_dispatch, and missing origin/main', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-mount-ci-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'repo');
  fs.mkdirSync(path.join(repo, path.dirname(ADMISSION_SOURCE)), {
    recursive: true,
  });
  const git = (args) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'test',
        GIT_COMMITTER_EMAIL: 'test@example.com',
      },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  const commit = (body, msg) => {
    fs.writeFileSync(path.join(repo, ADMISSION_SOURCE), body);
    git(['add', '--', ADMISSION_SOURCE]);
    git(['commit', '-m', msg]);
    return git(['rev-parse', 'HEAD']);
  };
  const baseBody =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n});\n";
  const ruleBody =
    "const GATEWAY_MOUNT_ADMISSION_RULES = Object.freeze({\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261128': GATEWAY_MOUNT_APPS,\n  'IRIS-GATEWAY-MOUNT-ADMISSION-20261206': Object.freeze(['research']),\n});\n";

  git(['init', '-b', 'main']);
  const baseMain = commit(baseBody, 'chore: base main');
  git(['update-ref', 'refs/remotes/origin/main', baseMain]);

  // Simulate a PR branch that adds the rule in commit A, then a second commit B.
  git(['checkout', '-q', '-b', 'pr-branch', baseMain]);
  const prRuleCommit = commit(ruleBody, 'chore: add research rule in PR');
  commit(`${ruleBody}// second PR commit\n`, 'chore: second PR commit');

  const commitUrl = (sha) =>
    `https://github.com/tutur3u/platform/commit/${sha}`;
  const writeEvent = (name, obj) => {
    const file = path.join(dir, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(obj));
    return file;
  };
  const shrinkNext = structuredClone(PREVIOUS);
  shrinkNext.files[GATEWAY_MOUNT_CONFIG].uses = 0;

  // Force-pushed PR synchronize (unreachable before, reachable PR base) passes on a shrink.
  const forcePushBase = resolveGuardBase({
    git,
    env: {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: writeEvent('pr-forcepush', {
        action: 'synchronize',
        before: 'ab'.repeat(20),
        pull_request: { base: { sha: baseMain } },
      }),
    },
  });
  assert.equal(forcePushBase, baseMain);
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, shrinkNext, {
      mountsAdded: [],
      baseRef: forcePushBase,
      readCommitPatch: gitCommitPatch(repo, forcePushBase),
    }),
    []
  );

  // PR synchronize with before = previous PR head still uses PR base, refusing the change-only rule commit.
  const syncBase = resolveGuardBase({
    git,
    env: {
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: writeEvent('pr-sync', {
        action: 'synchronize',
        before: prRuleCommit,
        pull_request: { base: { sha: baseMain } },
      }),
    },
  });
  assert.equal(syncBase, baseMain);
  assert.match(
    validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(commitUrl(prRuleCommit)),
      {
        mountsAdded: ['research'],
        baseRef: syncBase,
        readCommitPatch: gitCommitPatch(repo, syncBase),
      }
    ).join('\n'),
    /cannot read admission commit/u
  );

  // Release-please-style force-push on a non-default branch: shrink passes, change-only rule commit refused.
  const rpBase = resolveGuardBase({
    git,
    env: {
      GITHUB_EVENT_NAME: 'push',
      GITHUB_EVENT_PATH: writeEvent('rp-forcepush', {
        ref: 'refs/heads/release-please--branches--main',
        before: 'cd'.repeat(20),
        repository: { default_branch: 'main' },
      }),
    },
  });
  assert.equal(rpBase, baseMain);
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, shrinkNext, {
      mountsAdded: [],
      baseRef: rpBase,
      readCommitPatch: gitCommitPatch(repo, rpBase),
    }),
    []
  );
  assert.match(
    validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(commitUrl(prRuleCommit)),
      {
        mountsAdded: ['research'],
        baseRef: rpBase,
        readCommitPatch: gitCommitPatch(repo, rpBase),
      }
    ).join('\n'),
    /cannot read admission commit/u
  );

  // workflow_dispatch on a branch: legitimate change passes, change-only commit refused.
  const dispatchEvent = writeEvent('dispatch', {
    repository: { default_branch: 'main' },
  });
  const dispatchBase = resolveGuardBase({
    git,
    env: {
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_EVENT_PATH: dispatchEvent,
    },
  });
  assert.equal(dispatchBase, baseMain);
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, shrinkNext, {
      mountsAdded: [],
      baseRef: dispatchBase,
      readCommitPatch: gitCommitPatch(repo, dispatchBase),
    }),
    []
  );
  assert.match(
    validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(commitUrl(prRuleCommit)),
      {
        mountsAdded: ['research'],
        baseRef: dispatchBase,
        readCommitPatch: gitCommitPatch(repo, dispatchBase),
      }
    ).join('\n'),
    /cannot read admission commit/u
  );

  // Missing origin/main fails closed on workflow_dispatch and non-default push.
  git(['update-ref', '-d', 'refs/remotes/origin/main']);
  assert.throws(() =>
    resolveGuardBase({
      git,
      env: {
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_EVENT_PATH: dispatchEvent,
      },
    })
  );
});

test('validateAllowlistTransition default commit reader checks baseRef rather than HEAD', (t) => {
  const gitRoot = (args) =>
    execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  if (gitRoot(['rev-parse', '--is-shallow-repository']) === 'true') {
    t.skip('shallow repository cannot test default commit ancestry');
    return;
  }
  const ruleCommit = gitRoot([
    'log',
    '-1',
    '--format=%H',
    '-S',
    'IRIS-GATEWAY-MOUNT-ADMISSION-20261206',
    '--',
    ADMISSION_SOURCE,
  ]);
  assert.match(ruleCommit, /^[0-9a-f]{40}$/u);
  const beforeRule = gitRoot(['rev-parse', `${ruleCommit}^`]);
  const decision = `https://github.com/tutur3u/platform/commit/${ruleCommit}`;

  // With default readCommitPatch and baseRef = parent of ruleCommit, ruleCommit is NOT landed yet -> refused.
  assert.match(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(decision), {
      mountsAdded: ['research'],
      baseRef: beforeRule,
    }).join('\n'),
    /cannot read admission commit/u
  );
  // With baseRef = ruleCommit itself, ruleCommit IS an ancestor of baseRef -> admitted.
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(decision), {
      mountsAdded: ['research'],
      baseRef: ruleCommit,
    }),
    []
  );
});

test('resolveGuardBase picks the pre-change base by event type with no HEAD^1 fallback', () => {
  const beforeSha = '1'.repeat(40);
  const prBaseSha = '2'.repeat(40);
  const queueBaseSha = '3'.repeat(40);
  const mainTipSha = '4'.repeat(40);
  const mergeBaseSha = '5'.repeat(40);
  const makeGit = ({
    present = new Set(),
    originRef = 'origin/main',
    originCommit = mainTipSha,
    mergeBase = mergeBaseSha,
    ancestorOk = true,
  } = {}) => {
    const calls = [];
    const fn = (args) => {
      calls.push(args);
      if (args[0] === 'rev-parse' && args[1] === '--verify') {
        const target = args[2].replace(/\^\{commit\}$/u, '');
        if (target === originRef && present.has(originRef)) return originCommit;
        if (present.has(target)) return target;
        throw new Error(`missing ${target}`);
      }
      if (args[0] === 'merge-base' && args[1] === '--is-ancestor') {
        if (ancestorOk) return '';
        throw new Error('not ancestor');
      }
      if (args[0] === 'merge-base') {
        if (mergeBase) return mergeBase;
        throw new Error('no merge-base');
      }
      throw new Error(`unexpected git ${args.join(' ')}`);
    };
    fn.calls = calls;
    return fn;
  };
  const run = (git, env, payload) =>
    resolveGuardBase({
      git,
      env: { GITHUB_EVENT_PATH: '/ev.json', ...env },
      readFile: () => JSON.stringify(payload),
    });

  // 1. pull_request & pull_request_target (opened, synchronize, force-push): always pull_request.base.sha.
  for (const eventName of ['pull_request', 'pull_request_target', undefined]) {
    const env = eventName ? { GITHUB_EVENT_NAME: eventName } : {};
    // Force-push synchronize: absent before + present PR base -> PR base.
    assert.equal(
      run(makeGit({ present: new Set([prBaseSha]) }), env, {
        action: 'synchronize',
        before: beforeSha,
        pull_request: { base: { sha: prBaseSha } },
      }),
      prBaseSha
    );
    // Normal synchronize: present before (prev PR head) + present PR base -> PR base, never before.
    assert.equal(
      run(makeGit({ present: new Set([beforeSha, prBaseSha]) }), env, {
        action: 'synchronize',
        before: beforeSha,
        pull_request: { base: { sha: prBaseSha } },
      }),
      prBaseSha
    );
    assert.throws(
      () =>
        run(makeGit({ present: new Set(['HEAD^1']) }), env, {
          pull_request: { base: { sha: prBaseSha } },
        }),
      /missing/u
    );
  }

  // 2. merge_group: merge_group.base_sha only.
  assert.equal(
    run(
      makeGit({ present: new Set([queueBaseSha]) }),
      { GITHUB_EVENT_NAME: 'merge_group' },
      { merge_group: { base_sha: queueBaseSha } }
    ),
    queueBaseSha
  );
  assert.throws(
    () =>
      run(
        makeGit({ present: new Set(['HEAD^1']) }),
        { GITHUB_EVENT_NAME: 'merge_group' },
        { merge_group: {} }
      ),
    /no HEAD\^1 fallback/u
  );

  // 3. push to default branch: before must be non-zero and reachable.
  assert.equal(
    run(
      makeGit({ present: new Set([beforeSha]) }),
      { GITHUB_EVENT_NAME: 'push' },
      { ref: 'refs/heads/main', before: beforeSha }
    ),
    beforeSha
  );
  assert.throws(
    () =>
      run(
        makeGit({ present: new Set(['HEAD^1', 'origin/main']) }),
        { GITHUB_EVENT_NAME: 'push' },
        { ref: 'refs/heads/main', before: '0'.repeat(40) }
      ),
    /no HEAD\^1 fallback/u
  );
  assert.throws(
    () =>
      run(
        makeGit({ present: new Set(['HEAD^1']) }),
        { GITHUB_EVENT_NAME: 'push' },
        { ref: 'refs/heads/main', before: beforeSha }
      ),
    /missing/u
  );

  // 4. push to non-default branch (e.g. release-please force-push) & workflow_dispatch: origin/<default> merge-base.
  for (const [env, payload] of [
    [
      { GITHUB_EVENT_NAME: 'push' },
      {
        ref: 'refs/heads/release-please--branches--main',
        before: beforeSha,
        repository: { default_branch: 'main' },
      },
    ],
    [
      { GITHUB_EVENT_NAME: 'workflow_dispatch' },
      { repository: { default_branch: 'main' } },
    ],
  ]) {
    assert.equal(
      run(
        makeGit({ present: new Set(['origin/main', mergeBaseSha]) }),
        env,
        payload
      ),
      mergeBaseSha
    );
    assert.throws(
      () => run(makeGit({ present: new Set(['HEAD^1']) }), env, payload),
      /missing origin\/main/u
    );
    assert.throws(
      () =>
        run(
          makeGit({ present: new Set(['origin/main']), mergeBase: '' }),
          env,
          payload
        ),
      /no merge-base/u
    );
  }

  // 5. Missing event file, unreadable payload, or unknown event: fail closed, no HEAD^1.
  const headOnlyGit = makeGit({ present: new Set(['HEAD^1']) });
  assert.throws(
    () => resolveGuardBase({ git: headOnlyGit, env: {} }),
    /missing GITHUB_EVENT_PATH/u
  );
  assert.throws(
    () =>
      resolveGuardBase({
        git: headOnlyGit,
        env: { GITHUB_EVENT_PATH: '/missing.json' },
        readFile: () => {
          throw new Error('ENOENT');
        },
      }),
    /cannot read GITHUB_EVENT_PATH/u
  );
  assert.throws(
    () => run(headOnlyGit, { GITHUB_EVENT_NAME: 'schedule' }, {}),
    /no HEAD\^1 fallback/u
  );
  assert.equal(
    headOnlyGit.calls.some((args) => args.includes('HEAD^1')),
    false
  );
});
