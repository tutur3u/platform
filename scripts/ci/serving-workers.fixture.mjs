// Shared fakes for the serving-worker publication tests: a Cloudflare
// account, a public edge whose responses carry the answering version's
// x-tuturuuu-build stamp, a cf publisher and a stamped, sealed build output.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  BUILD_STAMP_HEADER,
  stampValue,
  VERSION_BINDING,
} from './serving-worker-stamp.mjs';
import { SEALED_ASSETS_DIR } from './serving-workers-smoke.mjs';

// Every harness() call makes a temp dir; remove them all when the test
// process ends so a gate host's os.tmpdir() does not fill up (GH-1726).
const created = [];
process.once('exit', () => {
  for (const dir of created) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort: one stuck dir must not stop the rest being removed.
    }
  }
});

export const SHA = 'a'.repeat(40);
export const LIVE = 'b'.repeat(40);
export const SERVING = '11111111-1111-4111-8111-111111111111';
export const CANDIDATE = '22222222-2222-4222-8222-222222222222';
export const OTHER = '33333333-3333-4333-8333-333333333333';
export const ENABLED = {
  SERVING_WORKERS_PUBLICATION: 'enabled',
  CLOUDFLARE_API_TOKEN: 'token',
  CLOUDFLARE_ACCOUNT_ID: 'account',
};
export const REHEARSAL = {
  ...ENABLED,
  SERVING_WORKERS_PUBLICATION: 'rehearse',
};
export const noSleep = async () => {};
export const servingOnly = [{ version_id: SERVING, percentage: 100 }];
/** The stamp a response from `version` of tuturuuu-<app> carries. */
export const stampOf = (app, version) => stampValue(`tuturuuu-${app}`, version);

/** A clock that only moves when the code under test sleeps. */
export function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}

/** A response stamped with the build that answered it. */
export function stamped(body, build, init = {}) {
  const response = new Response(body, init);
  if (build) response.headers.set(BUILD_STAMP_HEADER, build);
  return response;
}

/**
 * A build output directory: serving-schedules.json, plus (unless disabled) a
 * receipt stamped for `stampSha` and the sealed static assets at `assets`
 * (paths relative to the asset root).
 */
export function buildOutput({
  crons = [],
  assets = [],
  seal = true,
  stampSha = SHA,
  worker = 'tuturuuu-learn',
} = {}) {
  const out = mkdtempSync(path.join(tmpdir(), 'serving-workers-test-'));
  created.push(out);
  writeFileSync(
    path.join(out, 'serving-schedules.json'),
    JSON.stringify({ crons })
  );
  if (stampSha)
    writeFileSync(
      path.join(out, 'void-cf-receipt.json'),
      JSON.stringify({
        buildStamp: {
          header: BUILD_STAMP_HEADER,
          module: '__tuturuuu_build_stamp.mjs',
          binding: VERSION_BINDING,
          worker,
          commit: stampSha,
        },
      })
    );
  if (seal)
    for (const asset of assets) {
      const file = path.join(out, SEALED_ASSETS_DIR, asset);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, '');
    }
  return out;
}

/**
 * A rejection that hangs until the request's own signal aborts it, like a
 * provider that never answers.
 */
export const hang = (init) =>
  new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason));
  });

/** A fake Cloudflare account, public edge and cf publisher for one Worker. */
export function harness({
  smokeStatus = 200,
  smokeThrows = false,
  assignThrows = false,
  otherWriter = false,
  stageFails = false,
  stageHangs = false,
  stageLate = null,
  stageRetryRejected = null,
  assignLost = null,
  strayWriter = false,
  listingLag = 0,
  overrideLag = 0,
  crons = [],
  liveCrons = crons,
  candidateInfo = {},
  output = {},
  signer = true,
  appName = 'learn',
} = {}) {
  const state = {
    deployment: {
      id: 'd0',
      versions: [{ version_id: SERVING, percentage: 100 }],
    },
    n: 0,
    lag: 0,
    stale: null,
    staleReads: 0,
    writes: [],
  };
  const out = buildOutput({
    crons,
    assets: ['learn/assets/app.js'],
    ...output,
  });
  const setDeployment = (versions, message) => {
    state.n += 1;
    state.deployment = {
      id: `d${state.n}`,
      versions,
      annotations: { 'workers/message': message },
    };
    state.writes.push(versions);
    return state.deployment;
  };
  const fetchImpl = async (url, init = {}) => {
    const json = (result) =>
      new Response(JSON.stringify({ success: true, result }));
    // Version detail for the GH-446 rollback guard.
    const detail = /\/versions\/([0-9a-f-]+)$/u.exec(url);
    if (detail)
      return json({
        id: detail[1],
        resources: {
          bindings: signer
            ? [{ type: 'secret_text', name: 'APP_COORDINATION_TOKEN_SIGNER' }]
            : [],
        },
      });
    if (url.includes('/schedules'))
      return json({ schedules: liveCrons.map((cron) => ({ cron })) });
    if (url.includes('/deployments')) {
      if (init.method === 'POST') {
        const { versions, annotations } = JSON.parse(init.body);
        const message = annotations['workers/message'];
        const staging = versions.length === 2;
        const lands = (lag) => {
          state.stale = state.deployment;
          state.staleReads = lag;
          return setDeployment(versions, message);
        };
        // A stage that lands at once but answers only after `ms`, ignoring
        // the request's abort, while the listing lags by `lag` reads.
        // `onAnswer` runs just before the answer, e.g. to move a test clock.
        if (staging && stageLate) {
          const { id } = lands(stageLate.lag);
          await new Promise((resolve) => setTimeout(resolve, stageLate.ms));
          stageLate.onAnswer?.();
          return json({ id });
        }
        // A stage whose first attempt lands but times out, while the listing
        // lags by `stageRetryRejected` reads, and whose retry is rejected.
        if (staging && stageRetryRejected !== null) {
          state.stageAttempts = (state.stageAttempts ?? 0) + 1;
          if (state.stageAttempts === 1) {
            lands(stageRetryRejected);
            throw new DOMException('The operation timed out.', 'TimeoutError');
          }
          return new Response(
            JSON.stringify({ success: false, errors: [{ code: 10000 }] }),
            { status: 400 }
          );
        }
        // An assign that lands but whose response is lost to a timeout,
        // while the listing lags by `assignLost` reads.
        if (
          assignLost !== null &&
          versions.length === 1 &&
          versions[0].version_id === CANDIDATE
        ) {
          lands(assignLost);
          throw new DOMException('The operation timed out.', 'TimeoutError');
        }
        // A stage that never answers: `commit` decides whether it landed.
        if (staging && stageHangs) {
          if (stageHangs === 'commit') setDeployment(versions, message);
          return hang(init);
        }
        if (staging && stageFails) {
          setDeployment(versions, message);
          return new Response('', { status: 503 });
        }
        // Like the real API, a write answers with the deployment's id alone,
        // and the listing can show the previous deployment for a while.
        state.stale = state.deployment;
        state.staleReads = listingLag;
        const { id } = setDeployment(versions, message);
        if (strayWriter)
          state.deployment = {
            id: 'stray',
            versions: [{ version_id: OTHER, percentage: 100 }],
          };
        return json({ id });
      }
      if (state.staleReads > 0) {
        state.staleReads -= 1;
        return json({ deployments: [state.stale] });
      }
      return json({ deployments: [state.deployment] });
    }
    const override = init.headers?.['Cloudflare-Workers-Version-Overrides'];
    if (override && smokeThrows) throw new Error('edge unreachable');
    const active = state.deployment.versions.find(
      (v) => v.percentage === 100
    ).version_id;
    const build = (version) => stampOf('learn', version);
    if (url.endsWith('/api/build-info')) {
      const lagging = override && state.lag++ < overrideLag;
      const serves = override && !lagging ? CANDIDATE : active;
      return stamped(
        JSON.stringify(
          serves === CANDIDATE
            ? { appName, commitHash: SHA, ...candidateInfo }
            : { appName, commitHash: LIVE }
        ),
        build(serves)
      );
    }
    const serves = override ? CANDIDATE : active;
    const file = /\.(js|css)(?:\?|$)/u.exec(url);
    if (file)
      return stamped('content', build(serves), {
        headers: {
          'content-type': file[1] === 'js' ? 'text/javascript' : 'text/css',
        },
      });
    return stamped(
      '<script src="/learn/assets/app.js"></script>',
      build(serves),
      {
        status: override ? smokeStatus : 200,
      }
    );
  };
  const exec = (command, args) => {
    assert.equal(command, process.execPath);
    assert.equal(args[0], 'scripts/ci/void-cf-publisher.mjs');
    if (args[1] === 'publish')
      return `${JSON.stringify({ versionId: CANDIDATE, previousVersionId: SERVING })}\n`;
    assert.equal(args[1], 'assign');
    assert.equal(args[args.indexOf('--expect-current') + 1], SERVING);
    setDeployment(
      [{ version_id: otherWriter ? OTHER : CANDIDATE, percentage: 100 }],
      'assign'
    );
    if (assignThrows) throw new Error('did not serve');
    return JSON.stringify({ servedAfter: SHA });
  };
  return {
    state,
    out,
    options: {
      env: ENABLED,
      fetchImpl,
      exec,
      isAncestor: () => true,
      sleep: noSleep,
    },
  };
}
