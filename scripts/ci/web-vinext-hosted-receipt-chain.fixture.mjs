import assert from 'node:assert/strict';
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtureApp } from './web-vinext-seal.fixture.mjs';
import { sealFamily } from './web-vinext-seal.mjs';
import { BUNDLE_DIR, sha256 } from './web-vinext-sealed-artifact.mjs';
import { sealedVersionModules } from './web-vinext-hosted-accept.mjs';
import { SEAL_RUN, serving } from './web-vinext-hosted-accept.fixture.mjs';
import {
  BOTTOM,
  TOP,
  element,
  RUN_STARTED,
  SEAL_CREATED,
  SECOND_RUN,
  SECOND_SEAL_CREATED,
  SECOND_SHA,
} from './web-vinext-hosted-accept-chain.fixture.mjs';
import {
  deployment,
  FAMILY,
  NEXT,
  ORPHAN,
  providerFixture,
} from './web-vinext-hosted-provider.fixture.mjs';
import { failedRun, storedZip } from './web-vinext-hosted-receipt.fixture.mjs';
import { receiptSource } from './web-vinext-hosted-receipt-source.mjs';

function sealedUpload(t, id, sha, runId, createdAt, publishId) {
  const { root, app, out } = fixtureApp(t, { family: FAMILY, sha });
  const { seal, sealSha256: digest } = sealFamily({
    family: FAMILY,
    sha,
    appDir: app,
    outDir: out,
  });
  const version = element(id, () => {}, { sha, digest });
  const created = Date.parse(version.metadata.created_on);
  const leg = {
    candidateVersion: id,
    sealSha256: digest,
    status: 'uploaded',
    preimage: { version: serving.id, deployment: deployment.id },
  };
  const receipt = {
    runIdentity: String(publishId),
    sealRunId: runId,
    sha,
    failed: true,
    startedAt: new Date(created - 1000).toISOString(),
    finishedAt: new Date(created + 1000).toISOString(),
    families: { [FAMILY]: leg },
  };
  const modules = Object.keys(sealedVersionModules({ seal })).map((name) => {
    const asset = name === '_headers';
    return {
      name,
      content_type: asset ? 'text/plain' : 'application/javascript+module',
      content_base64: readFileSync(
        join(out, asset ? seal.assetsDir : BUNDLE_DIR, name),
        'base64'
      ),
    };
  });
  return {
    id,
    root,
    out,
    sha,
    digest,
    runId,
    createdAt,
    version,
    leg,
    receipt,
    run: failedRun(publishId),
    read: { id, main_module: 'index.mjs', modules },
  };
}

/** Mock only the Actions transport and attestation boundary. Read actual
 * receipt ZIPs, sealed directories, version resources and module bytes. */
export function receiptFixture(t, edit = () => {}) {
  const bottom = sealedUpload(t, BOTTOM, ORPHAN, SEAL_RUN, SEAL_CREATED, 101);
  const top = sealedUpload(
    t,
    TOP,
    SECOND_SHA,
    SECOND_RUN,
    SECOND_SEAL_CREATED,
    102
  );

  const calls = [];
  const verified = [];
  const config = {
    runStartedAt: RUN_STARTED,
    comparison: 'ahead',
    leftoverSeals: [],
  };
  edit({ bottom, top, config });
  const chain = config.single
    ? [bottom]
    : [bottom, top, ...(config.extra ?? [])];
  const uploads = [...chain];
  if (config.duplicate) {
    uploads.push({
      ...bottom,
      run: failedRun(99),
      receipt: { ...bottom.receipt, runIdentity: '99' },
    });
  }
  const gh = ([, path]) => {
    calls.push(path);
    if (path.includes('/workflows/')) {
      const runs = uploads.map(({ run }) => run).reverse();
      runs.splice(1, 0, ...(config.intervening ?? []));
      return { workflow_runs: runs };
    }
    if (path.endsWith('/runs/103'))
      return { id: 103, run_attempt: 1, run_started_at: config.runStartedAt };
    if (path.includes('/compare/')) return { status: config.comparison };
    const seal = uploads.find((upload) =>
      path.endsWith('/runs/' + upload.runId)
    );
    if (seal) return { display_title: 'Web vinext families ' + seal.sha };
    const source = uploads.find(
      ({ run }) =>
        path.endsWith('/runs/' + run.id) ||
        path.includes('/runs/' + run.id + '/') ||
        path.endsWith('/artifacts/' + run.id + '/zip')
    );
    assert.ok(source, path);
    if (path.endsWith('/runs/' + source.run.id)) return source.run;
    if (source.missing) return { artifacts: [] };
    const bytes = storedZip(
      'vinext-publish-receipt.json',
      JSON.stringify(source.receipt)
    );
    if (path.endsWith('/zip'))
      return source.unreadable ? Buffer.from('damaged') : bytes;
    return {
      artifacts: [
        {
          id: source.run.id,
          name: 'web-vinext-publish-receipt',
          expired: false,
          digest: 'sha256:' + sha256(bytes),
          size_in_bytes: bytes.length,
        },
      ],
    };
  };
  const verify = ({ runId, sha, outDir, requireExactRunHead }) => {
    const source = uploads.find((upload) => upload.runId === runId);
    assert.equal(requireExactRunHead, true);
    assert.equal(sha, source.sha);
    verified.push(runId);
    if (source.expired) throw new Error('seal unavailable');
    cpSync(source.out, join(outDir, 'sealed', FAMILY), { recursive: true });
    return {
      run: { id: runId, created_at: source.createdAt },
      receipt: { families: { [FAMILY]: { sealSha256: source.digest } } },
    };
  };
  const directory = bottom.root;
  const env = { GITHUB_RUN_ID: '103', RUNNER_TEMP: directory };
  const failedReceipts = receiptSource(NEXT, directory, env, {
    gh,
    verify,
    leftoverSeals: config.leftoverSeals,
  });
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: chain.at(-1).version,
    providerOptions: { failedReceipts, ...config.providerOptions },
    workerVersions: Object.fromEntries(
      uploads.map(({ id, read }) => [id + '?include=modules', read])
    ),
  });
  fixture.candidate.number = serving.number + chain.length + 1;
  for (const u of chain)
    fixture.beforeUpload.set('versions/' + u.id, u.version);
  fixture.beforeUpload.set(
    'versions?per_page=' + (chain.length + 1),
    fixture.versions(...chain.map((u) => u.id).reverse(), serving.id)
  );
  return {
    ...fixture,
    bottom,
    top,
    calls,
    verified,
    directory,
    failedReceipts,
  };
}
