import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { UNSIGNED_BUNDLE } from '../desktop-deployment/macos-bundle.mjs';
import { checkpointSha256 } from './stable-checkpoint.mjs';

const roles = {
  prepare: ['checkpoint'],
  package: ['checkpoint', 'source'],
  sign: ['checkpoint', 'engine'],
  installed: ['checkpoint'],
  publish: ['checkpoint'],
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const digest = /^[0-9a-f]{64}$/u;

export function scope(context, reservation, role) {
  const { run, phase } = context;
  assert.ok(
    Object.hasOwn(roles, phase) &&
      (roles[phase].includes(role) ||
        (phase === 'package' && role === 'unsigned'))
  );
  assert.match(run, /^[1-9]\d*$/u);
  assert.equal(reservation.run, run);
  assert.equal(reservation.active, true);
  assert.match(reservation.id, digest);
  return {
    run,
    phase,
    role,
    reservationId: reservation.id,
    target: 'darwin-arm64',
    checkpointSha256,
  };
}

export function pathOf(item) {
  return [
    '/v1/inputs',
    item.run,
    item.phase,
    item.reservationId,
    item.role,
    item.sha256,
  ].join('/');
}

export function validateInputs(
  inputs,
  origin,
  target,
  context,
  reservation,
  now,
  localPackage,
  stable
) {
  assert.equal(new URL(origin).protocol, 'https:');
  assert.equal(new URL(origin).origin, origin);
  const local = context.phase === 'package' && localPackage !== undefined;
  assert.deepEqual(
    Object.keys(inputs).sort(),
    local ? ['checkpoint', 'unsigned'] : roles[context.phase]
  );
  if (local) {
    assert.equal(stable.channel, 'stable');
    assert.deepEqual(localPackage, {
      ...stable,
      tree: target.tree,
      engineSource: target.engineSource,
      toolchain: target.toolchain,
      filename: UNSIGNED_BUNDLE,
      buildChecks: true,
      sha256: inputs.unsigned.plainSha256,
      size: inputs.unsigned.plainSize,
    });
  }
  for (const [role, item] of Object.entries(inputs)) {
    for (const [name, value] of Object.entries(
      scope(context, reservation, role)
    ))
      assert.equal(item[name], value);
    assert.ok(Number.isSafeInteger(item.expiresAt) && now < item.expiresAt);
    assert.ok(
      item.expiresAt <= reservation.expiresAt && item.expiresAt <= now + 300_000
    );
    for (const value of [item.size, item.plainSize])
      assert.ok(Number.isSafeInteger(value) && value > 0 && value <= 2 ** 30);
    for (const value of [item.sha256, item.plainSha256])
      assert.match(value, digest);
    assert.notEqual(item.sha256, item.plainSha256);
    assert.equal(item.url, origin + pathOf(item));
    if (role === 'engine') {
      assert.equal(item.plainSha256, target.engineSha256);
      assert.equal(item.plainSize, target.engineBytes);
    }
  }
}

// Protected staging encrypts for a pinned recipient before the store sees bytes.
// The store must implement create-only writes and atomic, expiring claims.
export async function stageInput(request, services) {
  const { context, reservation, role, origin, expiresAt } = request;
  const binding = scope(context, reservation, role);
  const now = services.clock();
  assert.ok(
    expiresAt > now &&
      expiresAt <= Math.min(now + 300_000, reservation.expiresAt)
  );
  const recipient = context.phase === 'sign' ? 'signing' : 'check';
  const bytes = await services.readApproved(binding);
  assert.ok(
    Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 2 ** 30
  );
  const plainSha256 = hash(bytes);
  const cipher = await services.encrypt(bytes, recipient);
  assert.ok(
    Buffer.isBuffer(cipher) && cipher.length > 0 && cipher.length <= 2 ** 30
  );
  const item = {
    ...binding,
    expiresAt,
    size: cipher.length,
    sha256: hash(cipher),
    plainSize: bytes.length,
    plainSha256,
  };
  assert.notEqual(item.sha256, plainSha256);
  const path = pathOf(item);
  assert.equal(await services.createOnly(path, cipher, expiresAt), true);
  return { ...item, url: origin + path };
}

export function requireCaller(claims, context, audience) {
  assert.equal(claims.iss, 'https://token.actions.githubusercontent.com');
  assert.equal(claims.aud, audience);
  assert.equal(claims.repository, 'tutur3u/platform');
  assert.equal(claims.event_name, 'schedule');
  assert.equal(claims.ref, 'refs/heads/main');
  assert.equal(
    claims.workflow_ref,
    'tutur3u/platform/.github/workflows/desktop-stable-promotion.yaml@refs/heads/main'
  );
  assert.equal(claims.workflow_sha, context.toolsSha);
  assert.equal(claims.sha, context.toolsSha);
  assert.equal(claims.run_id, context.run);
  assert.equal(claims.run_attempt, '1');
  assert.equal(
    claims.environment,
    context.phase === 'sign' ? 'desktop-beta' : 'desktop-stable-check'
  );
}

export async function takeInput(request, services) {
  const { token, context, item, origin, reservation, path } = request;
  requireCaller(await services.verifyOidc(token, origin), context, origin);
  const binding = scope(context, reservation, item.role);
  for (const [name, value] of Object.entries(binding))
    assert.equal(item[name], value);
  assert.equal(path, pathOf(item));
  assert.equal(item.url, origin + path);
  const now = services.clock();
  assert.ok(now < item.expiresAt && item.expiresAt <= reservation.expiresAt);
  const bytes = await services.takeOnce(path, binding, now);
  assert.equal(bytes.length, item.size);
  assert.equal(hash(bytes), item.sha256);
  return bytes;
}
