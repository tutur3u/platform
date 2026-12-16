import assert from 'node:assert/strict';
import { gatewayConfigPath } from '../active-app-mounts.mjs';
import { generateKeyPairSync } from 'node:crypto';
import test from 'node:test';
import { verifyGatewayWebRemoval } from './gateway-web-removal.mjs';
import {
  activeMountNames,
  webMountPublicationCheck,
} from './web-mount-publication.mjs';
import {
  acceptanceKeyFingerprint,
  verifyWebMountActivation,
  WEB_ACTIVE_MOUNTS_BINDING,
} from './web-mount-serving.mjs';
import {
  ancestry,
  receiptFor,
  signReceipt,
} from './web-mount-test-fixture.mjs';

const GATEWAY = 'tuturuuu-gateway';
const DRIVE = 'tuturuuu-drive';
const uuid = (n) => `0000000${n}-0000-4000-8000-000000000000`;
const now = Date.parse('2026-12-01T10:10:00Z');
const created = '2026-12-01T10:00:00Z';
const livePaths = '/drive,/drive/*,/chat,/chat/*';
const service = { binding: 'MOUNT_DRIVE', service: DRIVE };
const config = {
  vars: { GATEWAY_MOUNTED_PATHS: livePaths },
  services: [service],
};
const keys = generateKeyPairSync('ed25519');
const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
const keyFingerprint = acceptanceKeyFingerprint(keys.publicKey);
const plain = (name, text) => ({ type: 'plain_text', name, text });
const status = (worker, deploymentId, versionId) => ({
  worker,
  deploymentId: uuid(deploymentId),
  versionId: uuid(versionId),
});
const gateway = status(GATEWAY, 1, 2);
const satellite = status(DRIVE, 3, 4);
const binds = [
  plain('GATEWAY_MOUNTED_PATHS', livePaths),
  {
    type: 'service',
    name: service.binding,
    service: service.service,
  },
];
const callback = 'https://tuturuuu.com/drive/verify-token';

function deployment(identity) {
  return {
    id: identity.deploymentId,
    created_on: created,
    versions: [{ version_id: identity.versionId, percentage: 100 }],
  };
}

function fixture() {
  const workers = {
    [GATEWAY]: { deployment: deployment(gateway), bindings: binds },
    [DRIVE]: { deployment: deployment(satellite), bindings: [] },
  };
  const receipt = receiptFor({ gateway, satellite });
  const signed = (content = receipt) => signReceipt(content, keys.privateKey);
  const read = async (name, path) => {
    const { deployment, bindings } = workers[name];
    if (path === 'deployments')
      return { deployments: deployment ? [deployment] : [] };
    return { id: path.split('/')[1], resources: { bindings } };
  };
  return { workers, receipt, signed, read };
}

test('requires current 100%-serving app and gateway plus matching signed-in acceptance', async () => {
  const { read, signed } = fixture();
  await verifyWebMountActivation({
    app: 'drive',
    config,
    receipt: signed(),
    publicKey,
    keyFingerprint,
    read,
    now,
    ...ancestry,
  });
});

test('a deployed version and signed-in receipt are both necessary', async () => {
  const { workers, receipt, signed, read } = fixture();
  const verify = (proof) =>
    verifyWebMountActivation({
      app: 'drive',
      config,
      receipt: proof,
      publicKey,
      keyFingerprint,
      read,
      now,
      ...ancestry,
    });
  await assert.rejects(verify(undefined), /missing signed-in/u);
  await assert.rejects(
    verify(
      signed({ ...receipt, satellite: { ...satellite, versionId: uuid(5) } })
    ),
    /different serving satellite/u
  );
  await assert.rejects(
    verify(
      signed({ ...receipt, gateway: { ...gateway, deploymentId: uuid(5) } })
    ),
    /different serving gateway/u
  );
  await assert.rejects(
    verify(
      signed({
        ...receipt,
        qaStartedAt: '2026-11-30T10:00:30.000Z',
        verifiedAt: '2026-11-30T10:01:00.000Z',
        expiresAt: '2026-11-30T11:01:00.000Z',
      })
    ),
    /expired|stale/u
  );
  await assert.rejects(
    verify({ ...signed(), signature: `${'A'.repeat(86)}==` }),
    /signature/u
  );

  for (const name of [GATEWAY, DRIVE]) {
    const serving = workers[name].deployment;
    workers[name].deployment = undefined;
    await assert.rejects(verify(signed()), /version serving 100%/u);
    workers[name].deployment = {
      ...serving,
      versions: [
        { ...serving.versions[0], percentage: 90 },
        { version_id: uuid(5), percentage: 10 },
      ],
    };
    await assert.rejects(verify(signed()), /version serving 100%/u);
    workers[name].deployment = serving;
  }
});

test('the hosted publisher uses all sealed targets and resolves approval at their exact source SHA', async () => {
  const sha = '1'.repeat(40);
  const requests = [];
  const gh = ([command, path]) => {
    assert.equal(command, 'api');
    assert.ok(path.endsWith(`?ref=${sha}`));
    requests.push(path);
    const body = path.includes(gatewayConfigPath)
      ? JSON.stringify(config)
      : path.includes('/drive.txt')
        ? 'active'
        : 'pending';
    return {
      encoding: 'base64',
      content: Buffer.from(body).toString('base64'),
    };
  };
  const evidence = (found) => {
    assert.deepEqual(found, config);
    return async (app) => {
      assert.equal(app, 'drive');
    };
  };
  const targets = ['learn,drive', 'learn,drive'].map((activeMounts) => ({
    activeMounts,
  }));
  await webMountPublicationCheck({ sha, targets }, {}, gh, evidence)();
  assert.ok(requests.some((path) => path.includes('/drive.txt')));
  assert.throws(
    () =>
      webMountPublicationCheck(
        { sha, targets: [targets[0], { activeMounts: 'learn' }] },
        {},
        gh,
        evidence
      ),
    /disagree/u
  );
  assert.throws(
    () =>
      webMountPublicationCheck(
        { sha, targets: [{ activeMounts: 'learn' }] },
        {},
        gh,
        evidence
      ),
    /activation differs/u
  );
  assert.throws(
    () =>
      webMountPublicationCheck(
        { sha, targets: [{ activeMounts: 'learn,external' }] },
        {}
      ),
    /sessionless/u
  );
  assert.throws(() => activeMountNames('drive,drive'), /duplicate/i);
});

test('the hosted publisher accepts a source SHA that predates an unmounted activation record', async () => {
  const sha = '2'.repeat(40);
  const requests = [];
  const gh = ([, path]) => {
    requests.push(path);
    if (path.includes(gatewayConfigPath)) {
      return {
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(config)).toString('base64'),
      };
    }
    // Only the mounted apps' records exist at this SHA.
    const state = path.includes('/drive.txt')
      ? 'active'
      : path.includes('/chat.txt')
        ? 'pending'
        : null;
    if (state === null) throw new Error('HTTP 404: Not Found');
    return {
      encoding: 'base64',
      content: Buffer.from(state).toString('base64'),
    };
  };
  const checked = [];
  const evidence = () => async (app) => {
    checked.push(app);
  };
  await webMountPublicationCheck(
    { sha, targets: [{ activeMounts: 'learn,drive' }] },
    {},
    gh,
    evidence
  )();
  assert.deepEqual(checked, ['drive']);
  assert.deepEqual(
    requests
      .filter((path) => path.includes('web-mount-activations/'))
      .map((path) => path.split('web-mount-activations/')[1])
      .sort(),
    [`chat.txt?ref=${sha}`, `drive.txt?ref=${sha}`]
  );
  // An advertised app still needs its record at that SHA.
  assert.throws(
    () =>
      webMountPublicationCheck(
        { sha, targets: [{ activeMounts: 'learn,drive,forms' }] },
        {},
        gh,
        evidence
      ),
    /404/u
  );
});

test('Web removal verifies the launcher, callback and fallback artifacts before dropping a gateway route', async () => {
  const ids = [
    'api-core',
    'public-auth',
    'dashboard',
    'dashboard-apps',
    'web-rest',
  ];
  const families = ids.map((id) => ({
    id,
    worker: `tuturuuu-web-vinext-${id}`,
  }));
  const { workers, read } = fixture();
  workers[GATEWAY].bindings = [
    ...binds,
    plain('GATEWAY_WEB_FAMILIES', ids.slice(0, -1).join(',')),
    ...families.map(({ worker, id }) => ({
      type: 'service',
      service: worker,
      name: `WEB_FAMILY_${id.replaceAll('-', '_').toUpperCase()}`,
    })),
  ];
  for (const { worker } of families) {
    workers[worker] = {
      deployment: deployment(status(worker, 5, 6)),
      bindings: [plain(WEB_ACTIVE_MOUNTS_BINDING, 'learn,chat')],
    };
  }
  const check = () =>
    verifyGatewayWebRemoval({
      app: 'drive',
      expected: ['learn', 'chat'],
      read,
      families,
      gatewaySnapshot: gateway,
    });
  assert.equal((await check()).families.length, ids.length);
  for (const { worker } of families) {
    workers[worker].bindings = [
      plain(WEB_ACTIVE_MOUNTS_BINDING, 'learn,chat,drive'),
    ];
    await assert.rejects(check(), /different active-mount list/u);
    workers[worker].bindings = [plain(WEB_ACTIVE_MOUNTS_BINDING, 'learn,chat')];
  }
  workers[families.at(-1).worker].bindings = [];
  await assert.rejects(check(), /binding is missing/u);
});

test('refuses Cloudflare deployment responses not ordered newest first', async () => {
  const { signed } = fixture();
  const makeRead = (driveDeployments) => async (name, path) => {
    if (path === 'deployments') {
      return {
        deployments: name === DRIVE ? driveDeployments : [deployment(gateway)],
      };
    }
    return {
      id: path.split('/')[1],
      resources: { bindings: name === GATEWAY ? binds : [] },
    };
  };
  const verify = (driveDeployments) =>
    verifyWebMountActivation({
      app: 'drive',
      config,
      receipt: signed(),
      publicKey,
      keyFingerprint,
      read: makeRead(driveDeployments),
      now,
      ...ancestry,
    });

  // Newest-first (strictly decreasing and equal timestamps) is accepted.
  const older = {
    ...deployment(status(DRIVE, 7, 8)),
    created_on: '2026-12-01T09:55:00Z',
  };
  const equal = {
    ...deployment(status(DRIVE, 9, 10)),
    created_on: created,
  };
  await verify([deployment(satellite), equal, older]);

  // Out-of-order (a newer deployment appears after deployments[0]) is refused.
  const newer = {
    ...deployment(status(DRIVE, 7, 8)),
    created_on: '2026-12-01T10:05:00Z',
  };
  await assert.rejects(
    verify([deployment(satellite), newer]),
    /not ordered newest first/u
  );

  // Unparseable timestamp on a subsequent deployment is also refused.
  await assert.rejects(
    verify([deployment(satellite), { ...older, created_on: 'not-a-date' }]),
    /deployment timestamp is invalid/u
  );
});
