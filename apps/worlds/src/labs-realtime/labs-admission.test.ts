import { expect, it, vi } from 'vitest';
import {
  issueLabsAdmission,
  LABS_ADMISSION_TTL_SECONDS,
  labsRoomName,
  verifyLabsAdmission,
} from './labs-admission.ts';

const serverId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const secret = 'fixture-key-for-labs-admission-tests';
const epoch = 1_800_000_000;
const at =
  (seconds = epoch) =>
  () =>
    seconds * 1000;
const member = {
  id: actorId,
  role: 'member',
  sessionExpiresAt: epoch + 3600,
} as const;

it('validates the server before resolving an actor and skips denied actors', async () => {
  const resolveActor = vi.fn(async () => null);
  await expect(
    issueLabsAdmission('invalid', resolveActor, secret, at())
  ).resolves.toBeNull();
  expect(resolveActor).not.toHaveBeenCalled();
  await expect(
    issueLabsAdmission(serverId, resolveActor, secret, at())
  ).resolves.toBeNull();
  expect(resolveActor).toHaveBeenCalledExactlyOnceWith(serverId);
  expect(labsRoomName(serverId)).toBe(`worlds:labs:v1:${serverId}`);
});

it.each([
  { ...member, id: 'invalid' },
  { ...member, sessionExpiresAt: epoch },
  { ...member, sessionExpiresAt: epoch + 0.5 },
  { ...member, sessionExpiresAt: Infinity },
])(
  'does not mint a grant for an invalid or expired session (%#)',
  async (actor) => {
    await expect(
      issueLabsAdmission(serverId, async () => actor, secret, at())
    ).resolves.toBeNull();
  }
);

it.each([NaN, Infinity, -1, Number.MAX_VALUE])(
  'rejects an unusable clock value (%s)',
  async (now) => {
    const resolveActor = async () => member;
    await expect(
      issueLabsAdmission(serverId, resolveActor, secret, at(now))
    ).resolves.toBeNull();
    const token = await issueLabsAdmission(
      serverId,
      resolveActor,
      secret,
      at()
    );
    await expect(
      verifyLabsAdmission(token ?? '', secret, at(now))
    ).resolves.toBeNull();
  }
);

it.each([
  [10, 10, 10],
  [3600, LABS_ADMISSION_TTL_SECONDS, 900],
])(
  'caps grant and lease for a %s-second session',
  async (session, ttl, lease) => {
    const token = await issueLabsAdmission(
      serverId,
      async () => ({
        ...member,
        sessionExpiresAt: epoch + session,
      }),
      secret,
      at()
    );
    expect(token).toBeTruthy();
    const expected = {
      serverId,
      actorId,
      role: 'member',
      issuedAt: epoch,
      expiresAt: epoch + ttl,
      leaseUntil: epoch + lease,
    };
    await expect(
      verifyLabsAdmission(token ?? '', secret, at(epoch + ttl - 1))
    ).resolves.toEqual(expected);
    await expect(
      verifyLabsAdmission(token ?? '', secret, at(epoch + ttl))
    ).resolves.toBeNull();
    await expect(
      verifyLabsAdmission(token ?? '', secret, at(epoch - 1))
    ).resolves.toBeNull();
  }
);

it('requires the authorized role and audience independently of the signing key', async () => {
  await expect(
    issueLabsAdmission(serverId, async () => member, secret, at(), 'stop')
  ).resolves.toBeNull();
  const token = await issueLabsAdmission(
    serverId,
    async () => ({ ...member, role: 'admin' }),
    secret,
    at(),
    'stop'
  );
  expect(token).toBeTruthy();
  await expect(
    verifyLabsAdmission(token ?? '', secret, at(), 'stop')
  ).resolves.toMatchObject({ role: 'admin' });
  await expect(
    verifyLabsAdmission(token ?? '', secret, at(), 'join')
  ).resolves.toBeNull();
});

it('rejects malformed, overlong and wrong-key tokens', async () => {
  const token = await issueLabsAdmission(
    serverId,
    async () => member,
    secret,
    at()
  );
  expect(token).toBeTruthy();
  const [payload, signature] = (token ?? '').split('.');
  for (const invalid of [
    '',
    'A'.repeat(1025),
    `${token}.extra`,
    `${payload}.${signature}=`,
    `.${signature}`,
  ]) {
    await expect(
      verifyLabsAdmission(invalid, secret, at())
    ).resolves.toBeNull();
  }
  await expect(
    verifyLabsAdmission(
      token ?? '',
      'another-fixture-key-for-admission-tests',
      at()
    )
  ).resolves.toBeNull();
  await expect(
    verifyLabsAdmission(token ?? '', ' '.repeat(32), at())
  ).resolves.toBeNull();
});
