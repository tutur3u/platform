import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { productionPublicationHold } from './production-publication-policy.ts';
import {
  assertWave1ReleaseRef,
  splitUploadEnv,
} from './wave1-independent-publication.mjs';
import { publicInputsDigest, verify } from './wave1-native-artifact.mjs';
import { assertRouteFree } from './wave1-native-production-topology.mjs';

export const UPLOAD_BUDGET_MS = 17 * 60_000;

export function productionInputs({ app, sha, mode, env, appRoot, mark }) {
  mark('publisher budget', 'positive integer milliseconds');
  const budget = env.WAVE1_UPLOAD_BUDGET_MS;
  // A malformed budget would silently disable the deadline, so it refuses.
  assert.ok(
    budget === undefined || budget === '' || /^[1-9]\d{0,8}$/.test(budget),
    'WAVE1_UPLOAD_BUDGET_MS must be a positive whole number of milliseconds'
  );
  const deadlineAt = Date.now() + (budget ? Number(budget) : UPLOAD_BUDGET_MS);
  mark('production publication policy', 'app and publication path admitted');
  assert.equal(
    productionPublicationHold(`${app}-cloudflare.yaml`, {
      automatic: env.WAVE1_AUTOMATIC_PUBLICATION === 'true',
    }),
    undefined,
    'Production publication is held'
  );
  mark('GitHub release ref', 'ref admitted for this release');
  assertWave1ReleaseRef(env, sha);
  mark('GitHub publication event', 'push or workflow_dispatch');
  // A planner push calls the publisher; a manual dispatch is recovery.
  assert.ok(
    ['push', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME),
    'Production publication runs from a production push or dispatch'
  );
  mark('GitHub protected environment', 'per-app production environment');
  assert.equal(env.PUBLICATION_ENVIRONMENT, `wave1-${app}-production`);
  mark('GitHub source identity', 'source SHA matches GITHUB_SHA');
  assert.equal(env.GITHUB_SHA, sha);
  mark('GitHub run attempt identity', 'positive run attempt');
  assert.match(env.GITHUB_RUN_ATTEMPT ?? '', /^[1-9]\d*$/);
  mark('GitHub run identity', 'numeric run ID');
  assert.match(env.GITHUB_RUN_ID ?? '', /^\d+$/);
  mark('GitHub repository identity', 'owner and repository name');
  assert.match(env.GITHUB_REPOSITORY ?? '', /^[\w.-]+\/[\w.-]+$/);
  mark('GitHub step credential isolation', 'no ambient Cloudflare credentials');
  assert.ok(
    !env.CLOUDFLARE_STAGING_API_TOKEN && !env.CLOUDFLARE_API_TOKEN,
    'Only the named production credential is admitted'
  );
  const token = env.WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN;
  const topologyToken = env.WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN;
  mark(
    'Cloudflare read credential presence',
    'configured',
    'WAVE1_PRODUCTION_CLOUDFLARE_READ_TOKEN'
  );
  if (mode !== 'upload')
    assert.ok(topologyToken, 'Missing named read credential');
  mark('GitHub history credential presence', 'configured', 'GITHUB_TOKEN');
  if (mode === 'preflight')
    assert.ok(env.GITHUB_TOKEN, 'Missing history credential');
  if (mode === 'upload' || mode === 'all')
    assert.ok(token, 'Missing named production credential');
  mark(
    'Cloudflare deploy credential isolation',
    'deploy credential absent',
    'WAVE1_PRODUCTION_CLOUDFLARE_API_TOKEN'
  );
  if (mode === 'preflight' || mode === 'verify')
    assert.ok(!token, 'Deploy credential forbidden in read-only step');
  if (mode === 'upload')
    assert.ok(!topologyToken, 'Read credentials forbidden in upload step');
  const { leaseEnv, uploadEnv } =
    mode === 'upload' ? splitUploadEnv(env) : { leaseEnv: env, uploadEnv: env };
  mark('sealed production artifact kind', 'Wave-1 version-only artifact');
  appRoot ??= resolve('apps', app);
  // The Calendar artifact publisher always activates, so a staged
  // production upload refuses it first, before any read or state.
  assert.ok(
    !(
      app === 'calendar' &&
      existsSync(resolve(appRoot, 'calendar-artifact.json'))
    ),
    'Calendar artifact publication cannot upload a version without traffic'
  );
  const validate = () => {
    mark('production publication policy', 'app and publication path admitted');
    assert.equal(
      productionPublicationHold(`${app}-cloudflare.yaml`, {
        automatic: env.WAVE1_AUTOMATIC_PUBLICATION === 'true',
      }),
      undefined,
      'Production publication is held'
    );
    mark(
      'sealed production artifact verification',
      'complete artifact with matching app, source and digests'
    );
    const artifact = verify(appRoot, app, 'production', sha);
    mark('sealed Worker configuration read', 'valid config JSON');
    const parsedConfig = JSON.parse(readFileSync(artifact.config, 'utf8'));
    assertRouteFree(parsedConfig, mark);
    mark(
      'production public input digest',
      'matches the sealed artifact digest'
    );
    assert.equal(
      artifact.receipt.publicInputsSha256,
      publicInputsDigest(env),
      'Production public inputs differ'
    );
    mark(
      'production public input presence',
      'configured production public URL name',
      'NEXT_PUBLIC_SUPABASE_URL'
    );
    assert.ok(
      env.NEXT_PUBLIC_SUPABASE_URL &&
        !env.NEXT_PUBLIC_SUPABASE_URL.includes('.invalid'),
      'Production public configuration is not provisioned'
    );
    return { ...artifact, parsedConfig };
  };
  return {
    deadlineAt,
    token,
    topologyToken,
    validate,
    root: appRoot,
    leaseEnv,
    uploadEnv,
  };
}
