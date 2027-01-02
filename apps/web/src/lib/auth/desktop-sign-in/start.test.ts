import { randomBytes } from 'node:crypto';
import { beforeEach, expect, it, vi } from 'vitest';
import { channelNames, channels } from './channels';
import { proofHash } from './proof';
import { startDesktopSignIn } from './start';

const mocks = vi.hoisted(() => ({
  attest: vi.fn(),
  assert: vi.fn(),
  get: vi.fn(),
  set: vi.fn(),
  eval: vi.fn(),
  policy: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/native-integrity', () => ({
  createAppleIntegrityVerifier: mocks.policy,
}));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRatelimitRedisClient: async () => mocks,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: async () => ({ allowed: true }),
}));
vi.mock('./channels', async (original) => {
  const actual = await original<typeof import('./channels')>();
  // This isolated module never uses a release version.
  for (const channel of actual.channelNames) {
    Object.assign(actual.channels[channel], { versions: ['fixture'] });
  }
  return actual;
});

const digest = () => randomBytes(32).toString('base64url');
const request = (body: object, extra = {}) =>
  new Request('https://tuturuuu.com/api/v1/auth/desktop-sign-in/start', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
  });

const input = () => ({
  action: 'prove',
  channel: 'dev' as const,
  version: 'fixture',
  installation: digest(),
  challenge: digest(),
  state: digest(),
  port: 50123,
  nonce: digest(),
  attestation: digest(),
  assertion: digest(),
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.policy.mockReturnValue({ attest: mocks.attest, assert: mocks.assert });
  mocks.get.mockResolvedValue(null);
  mocks.set.mockResolvedValue('OK');
  mocks.eval.mockResolvedValue(1);
  mocks.attest.mockResolvedValue({
    platform: 'macos',
    environment: 'production',
    publicKey: digest(),
  });
  mocks.assert.mockResolvedValue(1);
});

it.each(channelNames)('selects only the exact %s policy', async (channel) => {
  const value = { ...input(), channel };
  const response = await startDesktopSignIn(request(value));
  expect(response.status).toBe(200);
  expect(Object.keys(await response.json())).toEqual(['attempt']);
  expect(mocks.policy).toHaveBeenCalledWith({
    teamId: '8H6TTBD6T8',
    bundleId: channels[channel].id,
    signingIdentifier: channels[channel].id,
    platform: 'macos',
    allowedValidationCategories: [6],
    allowedBundleVersions: ['fixture'],
    allowDevelopment: false,
  });
  expect(mocks.eval).toHaveBeenCalledTimes(2);
});

it('binds each proof to its purpose, channel, installation and request', () => {
  const first = input();
  const path = '/api/v1/auth/desktop-sign-in/start';
  const signed = proofHash('start', path, first, first.nonce);
  expect(proofHash('enroll', path, first, first.nonce)).not.toBe(signed);
  expect(proofHash('start', '/other', first, first.nonce)).not.toBe(signed);
  expect(proofHash('start', path, first, digest())).not.toBe(signed);
  for (const change of [
    { channel: 'stable' as const },
    { version: 'other' },
    { installation: digest() },
    { state: digest() },
    { challenge: digest() },
    { port: 50124 },
  ]) {
    expect(
      proofHash('start', path, { ...first, ...change }, first.nonce)
    ).not.toBe(signed);
  }
});

it('refuses a missing challenge and a lost counter race', async () => {
  mocks.eval.mockResolvedValueOnce(0);
  expect((await startDesktopSignIn(request(input()))).status).toBe(403);
  expect(mocks.attest).not.toHaveBeenCalled();
  mocks.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
  expect((await startDesktopSignIn(request(input()))).status).toBe(403);
  expect(mocks.assert).toHaveBeenCalledOnce();
});

it('does not publish for a web caller, unknown build or rejected proof', async () => {
  const value = input();
  const web = request(value, { origin: 'https://tuturuuu.com' });
  expect((await startDesktopSignIn(web)).status).toBe(403);
  const other = request({ ...value, version: 'other' });
  expect((await startDesktopSignIn(other)).status).toBe(403);
  expect(mocks.eval).not.toHaveBeenCalled();
  mocks.assert.mockRejectedValueOnce(new Error());
  expect((await startDesktopSignIn(request(value))).status).toBe(403);
  expect(mocks.eval).toHaveBeenCalledOnce();
});
