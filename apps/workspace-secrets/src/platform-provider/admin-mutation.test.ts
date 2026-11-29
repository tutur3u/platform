import { beforeEach, expect, it, vi } from 'vitest';
import { mutateCredential, type Mutation } from './admin-mutation';

const mocks = vi.hoisted(() => ({ sql: vi.fn(), verify: vi.fn() }));
vi.mock('./admin-registry', () => ({
  withRegistry: (
    _env: unknown,
    _role: unknown,
    run: (sql: unknown, environment: string) => unknown
  ) => run(mocks.sql, 'staging'),
}));
vi.mock('./verify', () => ({ verifyProviderCredential: mocks.verify }));
const env = {
  PLATFORM_PROVIDER_FINGERPRINT_KEY: btoa('x'.repeat(32)),
  WORKSPACE_SECRETS_KEK_V1: btoa('f'.repeat(32)),
  WORKSPACE_SECRETS_KEK_ACTIVE_VERSION: '1',
};
const request: Mutation = {
  actorId: 'actor',
  operationId: 'operation',
  id: 'credential',
  operation: 'rotate',
  payload: {
    expectedEpoch: 2,
    expectedRevision: 4,
    expectedSecretRevision: 1,
    credential: { apiKey: 'test-fixture' },
  },
};
const receipt = {
  revision: '5',
  secret_revision: '2',
  epoch: '3',
  outcome: 'success',
  replayed: false,
};
beforeEach(() => {
  vi.resetAllMocks();
});
it('returns a prior rotation without opening or rechecking the secret', async () => {
  mocks.sql.mockResolvedValueOnce([{ ...receipt, replayed: true }]);
  const response = await mutateCredential(env, request);
  expect(response).toEqual({
    ok: true,
    data: {
      revision: 5,
      secretRevision: 2,
      epoch: 3,
      outcome: 'success',
      replayed: true,
    },
  });
  expect(mocks.verify).not.toHaveBeenCalled();
  expect(mocks.sql).toHaveBeenCalledTimes(1);
});
it('verifies and seals rotation material before sending the registry mutation', async () => {
  mocks.sql
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ provider: 'openai' }])
    .mockResolvedValueOnce([receipt]);
  mocks.verify.mockResolvedValue('success');
  const response = await mutateCredential(env, request);
  expect(response.ok).toBe(true);
  const params = mocks.sql.mock.calls[2]!.slice(1);
  expect(params.slice(-3)[0]).toBe(1);
  expect(params.at(-1)).toBeInstanceOf(Uint8Array);
  expect(params.some((value) => value === 'test-fixture')).toBe(false);
});
it('maps conflicting operation IDs to a closed error without provider verification', async () => {
  mocks.sql.mockRejectedValue(
    Object.assign(new Error('fixture diagnostic'), { code: '23505' })
  );
  expect(await mutateCredential(env, request)).toEqual({
    ok: false,
    status: 409,
  });
  expect(mocks.verify).not.toHaveBeenCalled();
});

it('rejects inputs that cannot be fingerprinted before contacting the registry', async () => {
  const invalid = {
    ...request,
    payload: {
      ...request.payload,
      credential: { serviceAccount: { unexpected: 0.5 } },
    },
  };
  expect(await mutateCredential(env, invalid)).toEqual({
    ok: false,
    status: 400,
  });
  expect(mocks.sql).not.toHaveBeenCalled();
});
