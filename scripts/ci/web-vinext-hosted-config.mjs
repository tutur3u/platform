import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WEB_ACTIVE_MOUNTS_BINDING } from './web-mount-serving.mjs';
import {
  bindingMap,
  header,
  STAMP,
} from './web-vinext-hosted-candidate.mjs';
import { sealedModules as modules } from './web-vinext-hosted-accept.mjs';
import {
  creditsUpload,
  updateCreditsBinding,
} from './web-vinext-credits-binding.mjs';

export const ACCOUNT = 'e8912e2867beecc673d171907bf09649';

/**
 * The upload configuration for one family: the sealed build's bindings, which
 * must equal the serving version's apart from the build stamp, the active
 * mounts, the credits Hyperdrive and the SSO bindings admitted in `before.sso`.
 */
export function buildConfig(target, before, workerName) {
  const output = join(target.dir, 'output/v1/workers/default');
  const emitted = JSON.parse(
    readFileSync(join(output, 'worker.config.json'), 'utf8')
  );
  const live = before.version.resources;
  const runtime = live.script_runtime;
  const assets = runtime.assets;
  const flags = ['global_fetch_strictly_public', 'nodejs_compat'];
  assert.ok(
    emitted.name === workerName &&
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
    name: workerName,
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
  const sso = before.sso ?? {};
  const known = Object.fromEntries(
    Object.entries(emitted.env).filter(([, entry]) => entry.type !== 'secret')
  );
  // An SSO binding is compared with its admitted value, not the serving one:
  // the first release adds it, and later ones may change the switch or the list.
  // Apart from those, only api-core may gain a binding: the credits Hyperdrive.
  const liveBindings = updateCreditsBinding(
    bindingMap([
      ...live.bindings.filter(
        ({ type, name }) => type !== 'secret_text' && !Object.hasOwn(sso, name)
      ),
      ...Object.values(sso).filter(({ type }) => type !== 'secret_text'),
    ]),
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
