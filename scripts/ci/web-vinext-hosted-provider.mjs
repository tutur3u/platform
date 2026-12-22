import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { WEB_ACTIVE_MOUNTS_BINDING } from './web-mount-serving.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';
import {
  assertCandidate,
  assertSettingsProjection,
  assertUploadedNext,
  bindingMap,
  deploymentShares,
  expectedSettings,
  header,
  message,
  MESSAGE,
  normalizeCompatibilityFlags,
  serving,
  STAMP,
  UUID,
} from './web-vinext-hosted-candidate.mjs';
import {
  creditsUpload,
  updateCreditsBinding,
} from './web-vinext-credits-binding.mjs';
import { assertLeftoverSource } from './web-vinext-hosted-accept-chain.mjs';
import { baselineSha } from './web-vinext-hosted-secret-baseline.mjs';
import {
  readVersionModules,
  sealedModules as modules,
  sealedVersionModules,
} from './web-vinext-hosted-accept.mjs';
import {
  assertOutputModules,
  readLiveModules,
  reconcileLostUpload,
  retryVersionLag,
  TRANSPORT_FAILED,
} from './web-vinext-hosted-upload-reconcile.mjs';
import { withUploadFailure } from './web-vinext-hosted-upload-failure.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/`;
const WORKERS_API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/workers/`;
const ORIGIN = 'https://tuturuuu.com';
const WRANGLER_VERSION = '4.152.0';
// Staged and live probes retry only the known prior build, within one window.
// Edge propagation can outlast a few quick retries.
const SMOKE_WINDOW_MS = 120_000;
const run = promisify(execFile);
const routes = {
  'api-core': [['/api/build-info', 200]],
  'api-ops': [['/api/cron/process-notification-batches', 401]],
  'public-auth': [
    ['/login', 200],
    ['/vi/login', 200],
    ['/en/login', 200],
    ['/download', 200],
  ],
  dashboard: [['/personal', 307]],
  'dashboard-apps': [['/personal/tasks', 307]],
  'web-rest': [
    ['/changelog', 200],
    ['/serwist/sw.js', 200],
  ],
};
export const VINEXT_FAMILIES = Object.freeze(Object.keys(routes));

function worker(family) {
  assert.ok(Object.hasOwn(routes, family), 'Unknown Vinext family');
  return `tuturuuu-web-vinext-${family}`;
}

export function smokeStatusProbe(family, probe) {
  if (!Object.hasOwn(routes, family)) return;
  const route = routes[family].find(([path]) => path === probe?.path);
  if (
    !route ||
    probe.expected !== route[1] ||
    !Number.isInteger(probe.observed) ||
    probe.observed < 100 ||
    probe.observed > 599
  )
    return;
  return { path: route[0], expected: route[1], observed: probe.observed };
}

function buildConfig(target, before) {
  const output = join(target.dir, 'output/v1/workers/default');
  const emitted = JSON.parse(
    readFileSync(join(output, 'worker.config.json'), 'utf8')
  );
  const live = before.version.resources;
  const runtime = live.script_runtime;
  const assets = runtime.assets;
  const flags = ['global_fetch_strictly_public', 'nodejs_compat'];
  assert.ok(
    emitted.name === worker(target.family) &&
      !emitted.workersDev &&
      !emitted.previewUrls,
    'Emitted worker identity differs'
  );
  assert.equal(emitted.compatibilityDate, runtime.compatibility_date);
  assert.deepEqual([...emitted.compatibilityFlags].sort(), flags);
  assert.deepEqual([...runtime.compatibility_flags].sort(), flags);
  assert.equal(emitted.assets.htmlHandling, assets.html_handling);
  assert.equal(emitted.assets.notFoundHandling, assets.not_found_handling);
  assert.deepEqual(emitted.assets.runWorkerFirst, assets.raw_run_worker_first);
  const region = 'aws:ap-southeast-1';
  const placement =
    target.family === 'api-core' || target.family === 'api-ops'
      ? { mode: 'targeted', region }
      : null;
  assert.deepEqual(before.settings.placement ?? {}, placement ?? {});
  assert.deepEqual(emitted.placement ?? {}, placement ? { region } : {});
  const config = {
    name: worker(target.family),
    account_id: ACCOUNT,
    main: join(output, 'bundle/index.mjs'),
    no_bundle: true,
    find_additional_modules: true,
    base_dir: join(output, 'bundle'),
    rules: [
      { type: 'ESModule', globs: ['**/*.js', '**/*.mjs'], fallthrough: false },
    ],
    compatibility_date: emitted.compatibilityDate,
    compatibility_flags: emitted.compatibilityFlags,
    workers_dev: false,
    preview_urls: false,
    vars: {},
    services: [],
  };
  if (placement) config.placement = placement;
  if (Object.keys(modules(target)).some((name) => name.endsWith('.wasm'))) {
    config.rules.push({
      type: 'CompiledWasm',
      globs: ['**/*.wasm'],
      fallthrough: false,
    });
  }
  const known = Object.fromEntries(
    Object.entries(emitted.env).filter(([, entry]) => entry.type !== 'secret')
  );
  // Only api-core may gain a binding, and only the credits Hyperdrive.
  const liveBindings = updateCreditsBinding(
    bindingMap(live.bindings.filter(({ type }) => type !== 'secret_text')),
    target.family,
    target.creditsHyperdriveId
  );
  assert.deepEqual(
    Object.keys(known)
      .filter((name) => name !== WEB_ACTIVE_MOUNTS_BINDING)
      .sort(),
    Object.keys(liveBindings)
      .filter((name) => name !== WEB_ACTIVE_MOUNTS_BINDING)
      .sort(),
    'Binding names would change'
  );
  for (const [name, entry] of Object.entries(known)) {
    const old = liveBindings[name];
    switch (entry.type) {
      case 'text': {
        if (name === WEB_ACTIVE_MOUNTS_BINDING) {
          assert.equal(
            entry.value,
            target.activeMounts,
            'Sealed active mounts changed'
          );
          assert.ok(!old || old.type === 'plain_text');
          config.vars[name] = target.activeMounts;
          break;
        }
        const expected =
          name === STAMP ? target.seal.sha.slice(0, 12) : old.text;
        assert.ok(
          old.type === 'plain_text' && entry.value === expected,
          'Text binding would change'
        );
        config.vars[name] = expected;
        break;
      }
      case 'worker':
        assert.ok(
          old.type === 'service' &&
            entry.worker === old.service &&
            (entry.exportName ?? null) === (old.entrypoint ?? null) &&
            [undefined, null, 'production'].includes(old.environment),
          'Service binding would change'
        );
        config.services.push({
          binding: name,
          service: old.service,
          ...(old.entrypoint && { entrypoint: old.entrypoint }),
        });
        break;
      case 'hyperdrive':
        config.hyperdrive = creditsUpload(target.family, name, entry, old);
        break;
      case 'r2':
        assert.ok(
          old.type === 'r2_bucket' &&
            entry.name === old.bucket_name &&
            (entry.jurisdiction ?? null) === (old.jurisdiction ?? null),
          'R2 binding would change'
        );
        (config.r2_buckets ??= []).push({
          binding: name,
          bucket_name: old.bucket_name,
          ...(old.jurisdiction && { jurisdiction: old.jurisdiction }),
        });
        break;
      case 'images':
        assert.equal(old.type, 'images');
        config.images = { binding: name };
        break;
      case 'assets':
        assert.equal(old.type, 'assets');
        config.assets = {
          binding: name,
          directory: join(target.dir, target.seal.assetsDir),
          html_handling: assets.html_handling,
          not_found_handling: assets.not_found_handling,
          run_worker_first: assets.raw_run_worker_first,
        };
        break;
      default:
        throw new Error('Unsupported emitted binding type');
    }
  }
  assert.ok(
    !liveBindings[WEB_ACTIVE_MOUNTS_BINDING] ||
      config.vars[WEB_ACTIVE_MOUNTS_BINDING],
    'The upload cannot drop active-mount evidence'
  );
  assert.ok(
    config.assets && config.vars[STAMP],
    'Expected assets and build stamp'
  );
  assert.equal(
    readFileSync(join(config.assets.directory, '_headers'), 'utf8'),
    header(target.seal.sha)
  );
  return config;
}

export { matchesDigest } from './web-vinext-hosted-candidate.mjs';

export function cloudflareProvider({
  token,
  pinBranch = 'production',
  wrangler = resolve('node_modules/wrangler/bin/wrangler.js'),
  fetcher = fetch,
  smokeDelayMs = 6000,
  smokeWindowMs = SMOKE_WINDOW_MS,
  failedReceipts,
  acceptLeftovers = {},
  acceptWindow,
  leftoverSeals,
  operatorBaseline,
}) {
  assert.ok(
    typeof token === 'string' && token.trim(),
    'Missing protected Cloudflare credential'
  );
  const headers = { Authorization: `Bearer ${token}` };
  async function request(family, path, body) {
    let result;
    try {
      result = await fetcher(`${API}${worker(family)}/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { ...headers, 'Content-Type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(16_000),
      });
    } catch {
      throw new Error(TRANSPORT_FAILED);
    }
    if (!result.ok) {
      const error = new Error('Cloudflare request failed');
      error.status = result.status;
      error.codes = (await result.json().catch(() => ({}))).errors?.map(
        ({ code }) => code
      );
      throw error;
    }
    let data;
    try {
      data = await result.json();
    } catch {
      throw new Error(TRANSPORT_FAILED);
    }
    assert.equal(
      data.success,
      true,
      'Cloudflare did not confirm the operation'
    );
    return data.result;
  }
  const deployments = async (family) =>
    (await request(family, 'deployments')).deployments;
  const active = async (family) => {
    const [deployment] = await deployments(family);
    assert.match(deployment?.id ?? '', UUID);
    return deployment;
  };
  const version = async (family, id) => {
    assert.match(id, UUID);
    const result = await request(family, `versions/${id}`);
    assert.equal(result.id, id, 'Version readback differs');
    return result;
  };
  const latest = async (family) => {
    const id = (await request(family, 'versions?per_page=1')).items[0]?.id;
    assert.match(id ?? '', UUID, 'Missing latest version identity');
    return id;
  };
  async function parity(target, before, candidate) {
    const [publicSettings, scriptSettings, latestId] = await Promise.all([
      request(target.family, 'settings'),
      request(target.family, 'script-settings'),
      latest(target.family),
    ]);
    assert.equal(
      latestId,
      candidate ? candidate.id : (before.latestId ?? before.version.id),
      'Another version was uploaded'
    );
    assert.deepEqual(
      normalizeCompatibilityFlags(publicSettings),
      normalizeCompatibilityFlags(expectedSettings(target, before, candidate)),
      'Public settings changed'
    );
    assert.deepEqual(
      scriptSettings,
      before.scriptSettings,
      'Non-versioned settings changed'
    );
  }
  const readsOf = (family) => ({
    recent: (count = 2) => request(family, `versions?per_page=${count}`),
    readVersion: (id) => version(family, id),
    readModules: (id) =>
      readVersionModules({
        fetcher,
        headers,
        url: `${WORKERS_API}${worker(family)}/versions/${id}?include=modules`,
      }),
  });
  async function snapshot(target) {
    const { family } = target;
    const history = await deployments(family);
    const [deployment] = history;
    assert.match(deployment?.id ?? '', UUID);
    const versionId = serving(deployment);
    const [current, settings, scriptSettings, latestId] = await Promise.all([
      version(family, versionId),
      request(family, 'settings'),
      request(family, 'script-settings'),
      latest(family),
    ]);
    const projected =
      latestId === versionId ? current : await version(family, latestId);
    const reads = readsOf(family);
    // Operator edits and GH-446 secret writes serve an earlier build.
    const sha =
      operatorBaseline?.family === family
        ? await operatorBaseline.prove({
            target,
            deployment,
            current,
            latestId,
            reads,
          })
        : await baselineSha(target, current, reads);
    const projectedSha = assertSettingsProjection({
      family,
      current,
      currentSha: sha,
      projected,
      settings,
      scriptSettings,
    });
    // Secret values are opaque: prove the latest version's secret source.
    const acceptedLeftover = await assertLeftoverSource({
      named: acceptLeftovers[family],
      window: acceptWindow,
      leftoverSeals,
      target,
      current,
      currentSha: sha,
      projected,
      projectedSha,
      settings,
      scriptSettings,
      history,
      failedReceipts,
      expectedModules: sealedVersionModules(target),
      ...reads,
    });
    const before = {
      deployment,
      version: current,
      projected,
      latestId,
      settings,
      scriptSettings,
      sha,
      ...(acceptedLeftover && { acceptedLeftover }),
      ...(operatorBaseline?.family === family && { operatorBaseline: true }),
    };
    return { ...before, config: buildConfig(target, before) };
  }
  async function upload(target, before, folder) {
    if (operatorBaseline?.family === target.family)
      operatorBaseline.recheck(before, await snapshot(target));
    assert.equal(
      (await active(target.family)).id,
      before.deployment.id,
      'Preimage changed before upload'
    );
    await parity(target, before);
    const manifest = JSON.parse(
      readFileSync(resolve('node_modules/wrangler/package.json'), 'utf8')
    );
    assert.equal(
      manifest.version,
      WRANGLER_VERSION,
      'Unexpected Wrangler version'
    );
    const config = join(folder, 'upload.wrangler.json');
    const output = join(folder, 'uploaded');
    const receipt = join(folder, 'wrangler.jsonl');
    const ledger = join(folder, 'upload.ledger');
    const retryBlocked = `${ledger}.retry-blocked`;
    writeFileSync(config, JSON.stringify(before.config), { mode: 0o600 });
    const guard = fileURLToPath(
      new URL('./web-vinext-hosted-upload-guard.mjs', import.meta.url)
    );
    const expectedModules = modules(target);
    const uploadStartedAt = Date.now();
    try {
      await run(
        process.execPath,
        [
          '--import',
          guard,
          wrangler,
          'versions',
          'upload',
          '--config',
          config,
          '--outdir',
          output,
          '--message',
          message(target),
          '--tag',
          target.digest,
        ],
        {
          cwd: folder,
          timeout: 120_000,
          maxBuffer: 64 * 1024 * 1024,
          env: {
            PATH: process.env.PATH,
            HOME: folder,
            CI: 'true',
            CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
            CLOUDFLARE_API_TOKEN: token,
            WRANGLER_SEND_METRICS: 'false',
            WRANGLER_OUTPUT_FILE_PATH: receipt,
            VINEXT_UPLOAD_WORKER: worker(target.family),
            VINEXT_UPLOAD_LEDGER: ledger,
            VINEXT_PRODUCTION_SHA: target.seal.sha,
            VINEXT_PIN_BRANCH: pinBranch,
          },
        }
      );
    } catch (uploadError) {
      return withUploadFailure(uploadError, reconcileLostUpload, {
        target,
        before,
        output,
        expectedModules,
        ledger,
        retryBlocked,
        uploadStartedAt,
        uploadFinishedAt: Date.now(),
        active: () => active(target.family),
        latest: () => latest(target.family),
        readVersion: (id) => retryVersionLag(() => version(target.family, id)),
        recentVersions: () => request(target.family, 'versions?per_page=2'),
        parity: (candidate) => parity(target, before, candidate),
        readModules: () =>
          readLiveModules({
            fetcher,
            url: `${API}${worker(target.family)}/content/v2`,
            headers,
            expectedModules,
            mismatchMessage: 'Uploaded module bytes differ from seal',
          }),
      });
    }
    const ids = readFileSync(receipt, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (item) =>
          item.type === 'version-upload' &&
          item.version === 1 &&
          (item.worker_name == null ||
            item.worker_name === worker(target.family))
      );
    assert.ok(
      ids.length === 1 && existsSync(ledger),
      'Missing unique scoped upload receipt'
    );
    assertOutputModules(output, expectedModules);
    return retryVersionLag(async () => {
      const candidate = await version(target.family, ids[0].version_id);
      assertCandidate(target, before, candidate);
      assertUploadedNext(
        await request(target.family, 'versions?per_page=2'),
        candidate.id,
        before.latestId ?? before.version.id
      );
      await parity(target, before, candidate);
      return candidate;
    });
  }
  async function assign(
    target,
    expected,
    versions,
    marker,
    { onSending, onAccepted, rollback = false } = {}
  ) {
    const { family } = target;
    const current = await active(family);
    assert.equal(
      current.id,
      expected.id,
      'Active deployment changed before write'
    );
    assert.deepEqual(deploymentShares(current), deploymentShares(expected));
    if (!rollback)
      assertProductionGitRef(target.seal.sha, undefined, pinBranch);
    onSending?.();
    const accepted = await request(family, 'deployments', {
      strategy: 'percentage',
      versions: Object.entries(versions).map(([version_id, percentage]) => ({
        version_id,
        percentage,
      })),
      annotations: { [MESSAGE]: marker },
    });
    assert.match(accepted.id, UUID, 'Missing deployment receipt');
    onAccepted?.(accepted.id);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const after = await active(family);
      if (after.id !== current.id) {
        assert.equal(after.id, accepted.id, 'Another deployment took effect');
        assert.deepEqual(
          deploymentShares(after),
          versions,
          'Provider traffic readback differs'
        );
        return after;
      }
      await delay(1000);
    }
    throw new Error('Deployment readback did not settle');
  }
  async function verifyActive(target, deployment, candidate, before) {
    const current = await active(target.family);
    assert.equal(
      current.id,
      deployment.id,
      'Active provider deployment moved after smoke'
    );
    assert.equal(serving(current), candidate.id);
    const versionNow = await version(target.family, candidate.id);
    const { script_runtime: runtimeNow, ...resourcesNow } =
      versionNow.resources;
    const { script_runtime: runtime, ...resources } = candidate.resources;
    assert.deepEqual(resourcesNow, resources);
    assert.deepEqual(
      normalizeCompatibilityFlags(runtimeNow),
      normalizeCompatibilityFlags(runtime)
    );
    assert.deepEqual(versionNow.annotations, candidate.annotations);
    await parity(target, before, candidate);
    await readLiveModules({
      fetcher,
      url: `${API}${worker(target.family)}/content/v2`,
      headers,
      expectedModules: modules(target),
    });
    assert.equal(
      (await active(target.family)).id,
      deployment.id,
      'Deployment changed during module readback'
    );
  }

  async function smokeOne(
    target,
    [path, status],
    priorSha,
    candidate,
    deadline
  ) {
    const url = new URL(path, ORIGIN);
    while (performance.now() < deadline) {
      url.searchParams.set('vinext_probe', randomUUID());
      const response = await fetcher(url, {
        headers: {
          'Cache-Control': 'no-cache',
          ...(candidate && {
            'Cloudflare-Workers-Version-Overrides': `${worker(target.family)}="${candidate.id}"`,
          }),
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(
          Math.max(1, Math.min(8000, Math.floor(deadline - performance.now())))
        ),
      });
      const identity = response.headers.get('x-tuturuuu-build');
      if (response.status !== status)
        throw Object.assign(new Error('Canonical smoke status differs'), {
          probe: { path, expected: status, observed: response.status },
        });
      assert.equal(
        response.headers.get('x-gateway-family'),
        target.family,
        'Canonical route changed family'
      );
      if (identity === target.seal.sha) {
        if (path === '/api/build-info')
          assert.equal((await response.json()).commitHash, identity);
        else if (path === '/download')
          assert.match(await response.text(), /releases\/download\/desktop-v/u);
        else {
          if (status === 307) {
            const location = new URL(
              response.headers.get('location') ?? '',
              ORIGIN
            );
            assert.ok(
              location.origin === ORIGIN &&
                location.pathname.split('/').includes('login')
            );
          }
          await response.body?.cancel();
        }
        if (performance.now() < deadline) return;
        break;
      }
      await response.body?.cancel();
      assert.equal(
        identity,
        priorSha,
        'Canonical smoke saw an unexpected build identity'
      );
      if (deadline - performance.now() <= smokeDelayMs) break;
      await delay(smokeDelayMs);
    }
    throw new Error(
      'Canonical identity failed to reach the sealed SHA within the probe budget'
    );
  }

  const smoke = (target, priorSha, candidate) => {
    const deadline = performance.now() + smokeWindowMs;
    return Promise.all(
      routes[target.family].map((probe) =>
        smokeOne(target, probe, priorSha, candidate, deadline)
      )
    );
  };

  const versionIdentity = async (family, id) =>
    baselineSha({ family }, await version(family, id), readsOf(family));
  return {
    snapshot,
    active,
    upload,
    assign,
    parity,
    verifyActive,
    smoke,
    versionIdentity,
    version,
  };
}
