import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  createAppAuth: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@octokit/auth-app', () => ({ createAppAuth: mocks.createAppAuth }));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(async () => ({})),
}));
vi.mock('./private-db', () => ({
  privateDb: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }),
    }),
  }),
}));
vi.mock('./crypto', () => ({
  createEncryptedGitDataKey: vi.fn(),
  decryptGitDataKey: vi.fn(async () => Buffer.alloc(32)),
  decryptGitSecret: vi.fn((value: string) => value),
  encryptGitSecret: vi.fn(),
  gitSecretFingerprint: vi.fn(),
}));

import { getInstallationToken, normalizePrivateKey } from './credentials';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pkcs1 = privateKey.export({ format: 'pem', type: 'pkcs1' }).toString();
const pkcs8 = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();

describe('normalizePrivateKey', () => {
  it('turns the key file GitHub hands out into PKCS#8', () => {
    expect(pkcs1).toContain('BEGIN RSA PRIVATE KEY');
    expect(normalizePrivateKey(pkcs1)).toBe(pkcs8);
    expect(
      createPublicKey(normalizePrivateKey(pkcs1)).equals(
        createPublicKey(createPrivateKey(pkcs1))
      )
    ).toBe(true);
  });

  it('keeps a PKCS#8 key and accepts escaped line breaks', () => {
    expect(normalizePrivateKey(`\n${pkcs8}  `)).toBe(pkcs8);
    expect(normalizePrivateKey(pkcs1.replaceAll('\n', '\\n'))).toBe(pkcs8);
  });

  it('refuses anything that is not a complete RSA private key', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    for (const value of [
      '',
      'not a key',
      '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----',
      pkcs1.slice(0, 400),
      ec.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
      createPublicKey(privateKey)
        .export({ format: 'pem', type: 'spki' })
        .toString(),
    ]) {
      expect(() => normalizePrivateKey(value)).toThrow(
        'GitHub App private key is invalid'
      );
    }
  });
});

describe('getInstallationToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.createAppAuth.mockReturnValue(mocks.auth);
    mocks.auth.mockResolvedValue({
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      token: 'installation-token',
    });
  });

  it('asks for read access by the names GitHub uses', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        app_id: '1',
        data_key_ciphertext: 'data-key',
        enabled: true,
        installation_id: '2',
        private_key_encrypted: pkcs8,
      },
      error: null,
    });
    await expect(getInstallationToken(101)).resolves.toBe('installation-token');
    expect(mocks.auth).toHaveBeenCalledWith({
      permissions: {
        actions: 'read',
        checks: 'read',
        contents: 'read',
        issues: 'read',
        metadata: 'read',
        pull_requests: 'read',
        statuses: 'read',
      },
      repositoryIds: [101],
      type: 'installation',
    });
  });

  it('signs with PKCS#8 when the stored key is still PKCS#1', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        app_id: '1',
        data_key_ciphertext: 'data-key',
        enabled: true,
        installation_id: '2',
        private_key_encrypted: pkcs1,
      },
      error: null,
    });
    await getInstallationToken(103);
    expect(mocks.createAppAuth).toHaveBeenCalledWith({
      appId: '1',
      installationId: 2,
      privateKey: pkcs8,
    });
  });

  it('reads GitHub without a token while no access is stored or it is off', async () => {
    for (const data of [null, { enabled: false }]) {
      mocks.maybeSingle.mockResolvedValue({ data, error: null });
      await expect(getInstallationToken(102)).resolves.toBeNull();
    }
    expect(mocks.createAppAuth).not.toHaveBeenCalled();
  });
});
