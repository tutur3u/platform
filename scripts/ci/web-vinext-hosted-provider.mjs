import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  BUNDLE_DIR,
  listFiles,
  sha256,
} from './web-vinext-sealed-artifact.mjs';
import { assertProductionGitRef } from './web-vinext-hosted-pin.mjs';
import {
  assertCandidate,
  assertSettingsProjection,
  assertUploadedNext,
  bindingMap,
  expectedSettings,
  header,
  message,
  MESSAGE,
  normalizeCompatibilityFlags,
  STAMP,
} from './web-vinext-hosted-candidate.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const API = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/workers/scripts/`;
const ORIGIN = 'https://tuturuuu.com';
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u;
const SHA = /^[0-9a-f]{40}$/u;
const WRANGLER_VERSION = '4.152.0';
// Staged and live probes retry edge propagation within one 30 s deadline.
const SMOKE_ATTEMPTS = 4;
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

function serving(deployment) {
  assert.match(deployment.id, UUID);
  assert.ok(
    deployment.versions.length === 1 &&
      deployment.versions[0].percentage === 100,
    'Active rollout is split'
  );
  assert.match(deployment.versions[0].version_id, UUID);
  return deployment.versions[0].version_id;
}

const shares = (deployment) =>
  Object.fromEntries(
    deployment.versions.map(({ version_id, percentage }) => [
      version_id,
      percentage,
    ])
  );
const modules = (target) =>
  Object.fromEntries(
    Object.entries(target.seal.files)
      .filter(
        ([path]) =>
          path.startsWith(BUNDLE_DIR + '/') && /\.(?:m?js|wasm)$/u.test(path)
      )
      .map(([path, file]) => [path.slice(BUNDLE_DIR.length + 1), file.sha256])
  );

function previousSha(target, version) {
  const recorded = version.annotations?.[MESSAGE];
  const prefix = `vinext ${target.family} `;
  const sha = version.resources.script_runtime.assets.raw_headers?.match(
    /^\/\*\n  x-tuturuuu-build: ([a-f0-9]{40})\n$/u
  )?.[1];
  assert.ok(
    SHA.test(sha ?? '') &&
      (recorded === prefix + sha || recorded === prefix + sha.slice(0, 12)),
    'Unrecognized baseline build identity'
  );
  assert.equal(
    bindingMap(version.resources.bindings)[STAMP]?.text,
    sha.slice(0, 12)
  );
  return sha;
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
  const liveBindings = bindingMap(
    live.bindings.filter(({ type }) => type !== 'secret_text')
  );
  assert.deepEqual(
    Object.keys(known).sort(),
    Object.keys(liveBindings).sort(),
    'Binding names would change'
  );
  for (const [name, entry] of Object.entries(known)) {
    const old = liveBindings[name];
    switch (entry.type) {
      case 'text': {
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
  wrangler = resolve('node_modules/wrangler/bin/wrangler.js'),
  fetcher = fetch,
  smokeDelayMs = 6000,
}) {
  assert.ok(
    typeof token === 'string' && token.trim(),
    'Missing protected Cloudflare credential'
  );
  const headers = { Authorization: `Bearer ${token}` };
  async function request(family, path, body) {
    const result = await fetcher(`${API}${worker(family)}/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...headers, 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(16_000),
    });
    if (!result.ok) {
      const error = new Error('Cloudflare request failed');
      error.status = result.status;
      error.codes = (await result.json().catch(() => ({}))).errors?.map(
        ({ code }) => code
      );
      throw error;
    }
    const data = await result.json();
    assert.equal(
      data.success,
      true,
      'Cloudflare did not confirm the operation'
    );
    return data.result;
  }
  const active = async (family) => {
    const deployment = (await request(family, 'deployments')).deployments[0];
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
  async function snapshot(target) {
    const { family } = target;
    const deployment = await active(family);
    const versionId = serving(deployment);
    const [current, settings, scriptSettings, latestId] = await Promise.all([
      version(family, versionId),
      request(family, 'settings'),
      request(family, 'script-settings'),
      latest(family),
    ]);
    const projected =
      latestId === versionId ? current : await version(family, latestId);
    const sha = previousSha(target, current);
    assertSettingsProjection({
      family,
      current,
      currentSha: sha,
      projected,
      settings,
      scriptSettings,
    });
    // The uploader keeps these types from the latest upload. Cloudflare's
    // readback cannot establish that those values match the serving version.
    assert.ok(
      latestId === versionId ||
        !current.resources.bindings.some(
          ({ type }) => type === 'secret_text' || type === 'secret_key'
        ),
      'Cannot verify secret inheritance from the inactive latest version'
    );
    const before = {
      deployment,
      version: current,
      projected,
      latestId,
      settings,
      scriptSettings,
      sha,
    };
    return { ...before, config: buildConfig(target, before) };
  }
  async function upload(target, before, folder) {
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
    writeFileSync(config, JSON.stringify(before.config), { mode: 0o600 });
    const guard = fileURLToPath(
      new URL('./web-vinext-hosted-upload-guard.mjs', import.meta.url)
    );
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
          },
        }
      );
    } catch {
      throw new Error(
        'Version upload failed; inspect provider state before retry'
      );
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
    const found = Object.fromEntries(
      listFiles(output)
        .filter((name) => /\.(?:m?js|wasm)$/u.test(name))
        .map((name) => [name, sha256(readFileSync(join(output, name)))])
    );
    assert.deepEqual(
      found,
      modules(target),
      'Uploaded module bytes differ from seal'
    );
    for (let attempt = 0; ; attempt += 1) {
      try {
        const candidate = await version(target.family, ids[0].version_id);
        assertCandidate(target, before, candidate);
        assertUploadedNext(
          await request(target.family, 'versions?per_page=2'),
          candidate.id,
          before.latestId ?? before.version.id
        );
        await parity(target, before, candidate);
        return candidate;
      } catch (error) {
        if (
          attempt >= 3 ||
          error.status !== 404 ||
          !error.codes?.includes(100146)
        )
          throw error;
        await delay(2 ** attempt * 1000);
      }
    }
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
    assert.deepEqual(shares(current), shares(expected));
    if (!rollback) assertProductionGitRef(target.seal.sha);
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
          shares(after),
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
    const response = await fetcher(
      `${API}${worker(target.family)}/content/v2`,
      {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(25_000),
      }
    );
    assert.ok(response.ok, 'Could not read live module content');
    assert.match(
      response.headers.get('content-type') ?? '',
      /^multipart\/form-data;/iu
    );
    const found = {};
    for (const [key, part] of await response.formData()) {
      const name = typeof part === 'string' ? key : part.name || key;
      assert.ok(!Object.hasOwn(found, name), 'Duplicate live module name');
      found[name] = sha256(
        typeof part === 'string' ? part : Buffer.from(await part.arrayBuffer())
      );
    }
    assert.deepEqual(
      found,
      modules(target),
      'Live module bytes differ from seal'
    );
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
    for (
      let attempt = 0;
      attempt < SMOKE_ATTEMPTS && performance.now() < deadline;
      attempt += 1
    ) {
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
      assert.equal(response.status, status, 'Canonical smoke status differs');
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
        return;
      }
      await response.body?.cancel();
      assert.equal(
        identity,
        priorSha,
        'Canonical smoke saw an unexpected build identity'
      );
      if (attempt < SMOKE_ATTEMPTS - 1)
        await delay(
          Math.max(0, Math.min(smokeDelayMs, deadline - performance.now()))
        );
    }
    throw new Error(
      'Canonical identity failed to reach the sealed SHA within the probe budget'
    );
  }

  const smoke = (target, priorSha, candidate) => {
    const deadline = performance.now() + 30_000;
    return Promise.all(
      routes[target.family].map((probe) =>
        smokeOne(target, probe, priorSha, candidate, deadline)
      )
    );
  };

  return { snapshot, active, upload, assign, parity, verifyActive, smoke };
}
