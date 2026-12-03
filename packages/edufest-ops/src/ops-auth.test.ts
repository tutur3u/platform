import { describe, expect, it } from 'vitest';
import {
  base64url,
  decodeOpsSecret,
  hallUrl,
  opsAssertion,
  opsIdempotencyKey,
  opsNonce,
  verifyOpsAssertion,
} from './ops-auth';

describe('hallUrl', () => {
  it('joins paths while stripping trailing slashes from the base path', () => {
    expect(
      hallUrl(new URL('https://showcase.ieeai.net/edufest'), '/api/ops/actions')
        .href
    ).toBe('https://showcase.ieeai.net/edufest/api/ops/actions');
    expect(
      hallUrl(
        new URL('https://showcase.ieeai.net/edufest/'),
        '/api/ops/actions'
      ).href
    ).toBe('https://showcase.ieeai.net/edufest/api/ops/actions');
    expect(
      hallUrl(
        new URL('https://showcase.ieeai.net/edufest///'),
        '/api/ops/actions'
      ).href
    ).toBe('https://showcase.ieeai.net/edufest/api/ops/actions');
    expect(
      hallUrl(new URL('https://showcase.ieeai.net/'), '/api/ops/actions').href
    ).toBe('https://showcase.ieeai.net/api/ops/actions');
  });

  it('runs in linear time on long adversarial slash inputs (no polynomial ReDoS)', () => {
    const adversarialNonTrailing = new URL(
      `https://showcase.ieeai.net/${'/'.repeat(100_000)}a`
    );
    const adversarialAllTrailing = new URL(
      `https://showcase.ieeai.net/${'/'.repeat(100_000)}`
    );

    const start = performance.now();
    const res1 = hallUrl(adversarialNonTrailing, '/api/ops/actions');
    const res2 = hallUrl(adversarialAllTrailing, '/api/ops/actions');
    const elapsedMs = performance.now() - start;

    expect(res1.pathname).toBe(`${'/'.repeat(100_001)}a/api/ops/actions`);
    expect(res2.pathname).toBe('/api/ops/actions');
    // A polynomial scan of 100k slashes takes seconds; keep the bound loose for loaded CI runners.
    expect(elapsedMs).toBeLessThan(500);
  });
});

describe('ops-auth signing and verification', () => {
  it('accepts valid 32-byte secrets and rejects malformed inputs', () => {
    const keyBytes = new Uint8Array(32).map((_, i) => i + 1);
    const encoded = base64url(keyBytes);
    expect(encoded).toHaveLength(43);
    expect(decodeOpsSecret(encoded)).toEqual(keyBytes);
    expect(decodeOpsSecret(`  ${encoded}\n`)).toEqual(keyBytes);

    expect(decodeOpsSecret(undefined)).toBeNull();
    expect(decodeOpsSecret('')).toBeNull();
    expect(decodeOpsSecret('short')).toBeNull();
    expect(decodeOpsSecret(`${encoded}=`)).toBeNull();
    expect(decodeOpsSecret('!'.repeat(43))).toBeNull();
  });

  it('verifies valid assertions once and rejects replay, skew, and tampered headers', async () => {
    const key = new Uint8Array(32).map((_, i) => (i * 7) & 0xff);
    const path = '/edufest/api/ops/actions';
    const kind = 'kill.screens';
    const idempotencyKey = await opsIdempotencyKey('action-1');
    const body = '{"enabled":false}';
    const timestamp = 1_796_250_000;
    const nonce = opsNonce();
    const header = await opsAssertion({
      key,
      path,
      kind,
      idempotencyKey,
      body,
      timestamp,
      nonce,
    });

    const seen = new Set<string>();
    const claimNonce = async (value: string) => {
      if (seen.has(value)) return false;
      seen.add(value);
      return true;
    };

    expect(
      await verifyOpsAssertion({
        key,
        header,
        path,
        kind,
        idempotencyKey,
        body,
        nowSeconds: timestamp + 10,
        claimNonce,
      })
    ).toBe(true);

    // Replay rejected
    expect(
      await verifyOpsAssertion({
        key,
        header,
        path,
        kind,
        idempotencyKey,
        body,
        nowSeconds: timestamp + 10,
        claimNonce,
      })
    ).toBe(false);

    // Skew > 60s rejected
    expect(
      await verifyOpsAssertion({
        key,
        header,
        path,
        kind,
        idempotencyKey,
        body,
        nowSeconds: timestamp + 61,
        claimNonce: async () => true,
      })
    ).toBe(false);

    // Tampered body or malformed header rejected
    expect(
      await verifyOpsAssertion({
        key,
        header,
        path,
        kind,
        idempotencyKey,
        body: '{"enabled":true}',
        nowSeconds: timestamp,
        claimNonce: async () => true,
      })
    ).toBe(false);
    expect(
      await verifyOpsAssertion({
        key,
        header: null,
        path,
        kind,
        idempotencyKey,
        body,
        nowSeconds: timestamp,
        claimNonce: async () => true,
      })
    ).toBe(false);
  });
});
