import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  assertLiveAncestor,
  assertPublishRef,
  preparePublish,
  publishFamilies,
  resolveTriggerAdmission,
} from './web-vinext-hosted-publish.mjs';
import { fixtureApp } from './web-vinext-seal.fixture.mjs';

const LIVE = '1'.repeat(40);
const CANDIDATE = '2'.repeat(40);
const MAIN_TIP = '3'.repeat(40);
const OFF_MAIN = '4'.repeat(40);
const NEWER_LIVE = '5'.repeat(40);
const INTERMEDIATE = '6'.repeat(40);
const RUN = '46406266303';
const DIGEST = 'b'.repeat(64);

function aheadCompare(base, head) {
  return {
    status: 'ahead',
    ahead_by: 2,
    behind_by: 0,
    total_commits: 2,
    base_commit: { sha: base },
    merge_base_commit: { sha: base },
    commits: [{ sha: head }],
    files: [],
  };
}

function behindCompare(base, head) {
  return {
    status: 'behind',
    ahead_by: 0,
    behind_by: 2,
    total_commits: 0,
    base_commit: { sha: base },
    merge_base_commit: { sha: head },
    commits: [],
    files: [],
  };
}

function divergedCompare(base) {
  return {
    status: 'diverged',
    ahead_by: 1,
    behind_by: 1,
    total_commits: 1,
    base_commit: { sha: base },
    merge_base_commit: { sha: INTERMEDIATE },
    commits: [],
    files: [],
  };
}

function mockMainGh({ mainTip, compares = {} }) {
  return ([, path]) => {
    if (path.endsWith('git/ref/heads/main')) {
      return {
        ref: 'refs/heads/main',
        object: { type: 'commit', sha: mainTip },
      };
    }
    if (path.endsWith('deployment-branch-policies')) {
      return { branch_policies: [{ name: 'main', type: 'branch' }] };
    }
    if (path.endsWith('environments/web-vinext-production-publish')) {
      return {
        name: 'web-vinext-production-publish',
        deployment_branch_policy: {
          custom_branch_policies: true,
          protected_branches: false,
        },
      };
    }
    const compareMatch =
      /\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40})\?/u.exec(path);
    if (compareMatch) {
      const key = `${compareMatch[1]}...${compareMatch[2]}`;
      if (Object.hasOwn(compares, key)) {
        const entry = compares[key];
        if (entry instanceof Error) throw entry;
        return entry;
      }
    }
    throw new Error(`unexpected gh path: ${path}`);
  };
}

test('main publish pin passes when candidate is the exact main tip and not older than live', () => {
  const gh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${LIVE}...${MAIN_TIP}`]: aheadCompare(LIVE, MAIN_TIP),
    },
  });

  assert.doesNotThrow(() =>
    assertPublishRef(MAIN_TIP, 'main', gh, { liveShas: [LIVE] })
  );
  assert.doesNotThrow(() =>
    assertPublishRef(MAIN_TIP, 'main', gh, { liveShas: [MAIN_TIP] })
  );
});

test('main publish pin passes when candidate is an ancestor of main and not older than live', () => {
  const gh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${CANDIDATE}...${MAIN_TIP}`]: aheadCompare(CANDIDATE, MAIN_TIP),
      [`${LIVE}...${CANDIDATE}`]: aheadCompare(LIVE, CANDIDATE),
    },
  });

  assert.doesNotThrow(() =>
    assertPublishRef(CANDIDATE, 'main', gh, { liveShas: [LIVE] })
  );

  // preparePublish on main accepts an ancestor commit without rejecting before seal verification.
  assert.throws(
    () =>
      preparePublish({
        sha: CANDIDATE,
        runId: RUN,
        families: 'dashboard',
        directory: '/unused',
        independent: true,
        env: { VINEXT_WORKFLOW_SHA: MAIN_TIP },
        digest: () => '7'.repeat(64),
        gh,
        verify: () => ({ families: ['api-core'] }),
      }),
    /requested family is missing/u
  );
});

test('main publish pin rejects an off-main commit (diverged or behind main)', () => {
  const divergedGh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${OFF_MAIN}...${MAIN_TIP}`]: divergedCompare(OFF_MAIN),
    },
  });
  assert.throws(
    () => assertPublishRef(OFF_MAIN, 'main', divergedGh),
    /Release branch main does not contain/u
  );

  const behindGh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${OFF_MAIN}...${MAIN_TIP}`]: behindCompare(OFF_MAIN, MAIN_TIP),
    },
  });
  assert.throws(
    () => assertPublishRef(OFF_MAIN, 'main', behindGh),
    /Release branch main does not contain/u
  );

  assert.throws(
    () =>
      resolveTriggerAdmission(
        {
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_REF: 'refs/heads/main',
          VINEXT_INDEPENDENT_RELEASE: 'true',
          VINEXT_SOURCE_SHA: OFF_MAIN,
          TRIGGER_HEAD_SHA: MAIN_TIP,
          VINEXT_SEAL_RUN_ID: RUN,
          VINEXT_FAMILIES: 'dashboard',
        },
        divergedGh
      ),
    /not reachable from the dispatched main head/u
  );
});

test('main publish pin rejects a candidate older than the live family SHA even when reachable from main', async (t) => {
  const gh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${CANDIDATE}...${MAIN_TIP}`]: aheadCompare(CANDIDATE, MAIN_TIP),
      [`${NEWER_LIVE}...${CANDIDATE}`]: behindCompare(NEWER_LIVE, CANDIDATE),
    },
  });

  assert.throws(
    () => assertPublishRef(CANDIDATE, 'main', gh, { liveShas: [NEWER_LIVE] }),
    /older than or divergent from the live family SHA/u
  );

  // Also prove assertLiveAncestor rejects candidate older than live (live ahead of candidate).
  await assert.rejects(
    assertLiveAncestor(NEWER_LIVE, CANDIDATE, {
      token: 'fixture-token',
      fetcher: async () =>
        new Response(JSON.stringify(aheadCompare(CANDIDATE, NEWER_LIVE)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    }),
    /newer or divergent live source/u
  );

  // And prove publishFamilies passes live family SHAs into checkPin and blocks upload on downgrade.
  const f = fixtureApp(t);
  const directory = join(f.root, 'work');
  mkdirSync(directory);
  let uploaded = false;
  const baseline = {
    deployment: {
      id: 'baseline',
      versions: [{ version_id: 'preimage', percentage: 100 }],
    },
    version: {
      id: 'preimage',
      annotations: {
        'workers/tag': '',
        'workers/message': `vinext dashboard ${NEWER_LIVE}`,
      },
    },
    sha: NEWER_LIVE,
  };
  await assert.rejects(
    publishFamilies(
      {
        sha: CANDIDATE,
        runId: RUN,
        targets: [
          { family: 'dashboard', digest: DIGEST, seal: { sha: CANDIDATE } },
        ],
      },
      {
        provider: {
          snapshot: async () => baseline,
          upload: async () => {
            uploaded = true;
            return { id: 'candidate' };
          },
        },
        directory,
        receiptPath: join(f.root, 'receipt.json'),
        checkPin: (liveShas) =>
          assertPublishRef(CANDIDATE, 'main', gh, { liveShas }),
        runIdentity: '999',
      }
    ),
    /older than or divergent from the live family SHA/u
  );
  assert.equal(uploaded, false, 'must not upload a downgrade candidate');
});

test('main publish pin fails closed on non-fast-forward main rewrites even if candidate stays reachable', (t) => {
  const f = fixtureApp(t);
  const REWRITTEN_MAIN = '7'.repeat(40);
  const actionsEnv = {
    GITHUB_ACTIONS: 'true',
    RUNNER_TEMP: f.root,
    GITHUB_RUN_ID: '123456',
    GITHUB_RUN_ATTEMPT: '1',
  };

  // First observation records MAIN_TIP cleanly.
  const firstGh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${CANDIDATE}...${MAIN_TIP}`]: aheadCompare(CANDIDATE, MAIN_TIP),
    },
  });
  assert.doesNotThrow(() =>
    assertPublishRef(CANDIDATE, 'main', firstGh, { env: actionsEnv })
  );

  // If main is force-pushed to REWRITTEN_MAIN (still descending from CANDIDATE
  // but dropping MAIN_TIP), the monotonic rewrite guard rejects it.
  const rewrittenGh = mockMainGh({
    mainTip: REWRITTEN_MAIN,
    compares: {
      [`${CANDIDATE}...${REWRITTEN_MAIN}`]: aheadCompare(
        CANDIDATE,
        REWRITTEN_MAIN
      ),
      [`${MAIN_TIP}...${REWRITTEN_MAIN}`]: divergedCompare(MAIN_TIP),
    },
  });
  assert.throws(
    () => assertPublishRef(CANDIDATE, 'main', rewrittenGh, { env: actionsEnv }),
    /Main was rewritten after dispatch/u
  );

  // Also fails when resolveTriggerAdmission observes a rewritten main dropping TRIGGER_HEAD_SHA.
  assert.throws(
    () =>
      resolveTriggerAdmission(
        {
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_REF: 'refs/heads/main',
          VINEXT_INDEPENDENT_RELEASE: 'true',
          VINEXT_SOURCE_SHA: CANDIDATE,
          TRIGGER_HEAD_SHA: MAIN_TIP,
          VINEXT_SEAL_RUN_ID: RUN,
          VINEXT_FAMILIES: 'dashboard',
        },
        mockMainGh({
          mainTip: REWRITTEN_MAIN,
          compares: {
            [`${CANDIDATE}...${MAIN_TIP}`]: aheadCompare(CANDIDATE, MAIN_TIP),
            [`${CANDIDATE}...${REWRITTEN_MAIN}`]: aheadCompare(
              CANDIDATE,
              REWRITTEN_MAIN
            ),
            [`${MAIN_TIP}...${REWRITTEN_MAIN}`]: divergedCompare(MAIN_TIP),
          },
        })
      ),
    /Main was rewritten after dispatch/u
  );
});

test('main publish pin rejects mixed multi-family live SHAs when any family is newer, and production stays exact-tip', () => {
  const gh = mockMainGh({
    mainTip: MAIN_TIP,
    compares: {
      [`${CANDIDATE}...${MAIN_TIP}`]: aheadCompare(CANDIDATE, MAIN_TIP),
      [`${LIVE}...${CANDIDATE}`]: aheadCompare(LIVE, CANDIDATE),
      [`${NEWER_LIVE}...${CANDIDATE}`]: behindCompare(NEWER_LIVE, CANDIDATE),
    },
  });
  assert.throws(
    () =>
      assertPublishRef(CANDIDATE, 'main', gh, {
        liveShas: [LIVE, NEWER_LIVE],
      }),
    /older than or divergent from the live family SHA/u
  );

  const prodGh = ([, path]) => {
    if (path.endsWith('git/ref/heads/production')) {
      return {
        ref: 'refs/heads/production',
        object: { type: 'commit', sha: MAIN_TIP },
      };
    }
    throw new Error(`unexpected gh path: ${path}`);
  };
  assert.doesNotThrow(() => assertPublishRef(MAIN_TIP, 'production', prodGh));
  assert.throws(
    () => assertPublishRef(CANDIDATE, 'production', prodGh),
    /Release branch production does not resolve/u
  );
});
