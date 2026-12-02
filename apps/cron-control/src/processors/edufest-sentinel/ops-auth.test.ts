import { describe, expect, it } from 'vitest';
import {
  decodeOpsSecret,
  hallUrl,
  opsAssertion,
  opsIdempotencyKey,
  OPS_ASSERTION_HEADER,
  receiveHallAction,
  verifyOpsAssertion,
} from '@tuturuuu/edufest-ops';

// Contract vector shared with the Hall: fixed key, path, kind, key, body,
// time and nonce must produce exactly this assertion.
const KEY = 'BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc';
const VECTOR = {
  path: '/edufest/api/ops/actions',
  kind: 'shard.restart',
  idempotencyKey: '00000000-0000-8000-8000-000000000000',
  body: '{"id":"a1","kind":"shard.restart","revert":false,"params":{"shard":"s2"},"source":"edufest-sentinel"}',
  timestamp: 1_796_000_000,
  nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
};

describe('Hall ops assertion', () => {
  const key = decodeOpsSecret(KEY) as Uint8Array;

  it('decodes only 32-byte base64url secrets', () => {
    expect(key).toHaveLength(32);
    expect(decodeOpsSecret('short')).toBeNull();
    expect(decodeOpsSecret(`${KEY}=`)).toBeNull();
    expect(decodeOpsSecret(undefined)).toBeNull();
  });

  it('matches the pinned contract vector', async () => {
    expect(await opsAssertion({ key, ...VECTOR })).toBe(EXPECTED);
  });

  it('verifies once, and rejects a changed body, an old timestamp or a reused nonce', async () => {
    const header = await opsAssertion({ key, ...VECTOR });
    const base = { key, header, ...VECTOR, nowSeconds: VECTOR.timestamp + 30 };
    expect(
      await verifyOpsAssertion({
        ...base,
        body: `${VECTOR.body} `,
        claimNonce: async () => true,
      })
    ).toBe(false);
    expect(
      await verifyOpsAssertion({
        ...base,
        kind: 'killswitch.flip',
        claimNonce: async () => true,
      })
    ).toBe(false);
    expect(
      await verifyOpsAssertion({
        ...base,
        nowSeconds: VECTOR.timestamp + 61,
        claimNonce: async () => true,
      })
    ).toBe(false);
    const seen = new Set<string>();
    const claimNonce = async (nonce: string) => {
      if (seen.has(nonce)) return false;
      seen.add(nonce);
      return true;
    };
    expect(await verifyOpsAssertion({ ...base, claimNonce })).toBe(true);
    expect(await verifyOpsAssertion({ ...base, claimNonce })).toBe(false);
  });

  it('derives a stable version-8 UUID per action and revert', async () => {
    const a = await opsIdempotencyKey('a1');
    expect(a).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u
    );
    expect(await opsIdempotencyKey('a1')).toBe(a);
    expect(await opsIdempotencyKey('a1:revert')).not.toBe(a);
  });

  it('enforces parameters and separates confirmation from mutation', async () => {
    const id = 'rehearsal-action';
    const idempotencyKey = await opsIdempotencyKey(id);
    const invoke = async (
      params: unknown,
      confirmOnly: boolean,
      signedConfirm = confirmOnly
    ) => {
      const body = JSON.stringify({
        id,
        kind: 'shard.restart',
        revert: false,
        params,
        source: 'edufest-sentinel',
      });
      const nonce = 'AAAAAAAAAAAAAAAAAAAAAA';
      const assertion = await opsAssertion({
        ...VECTOR,
        body,
        key,
        idempotencyKey,
        nonce,
        confirmOnly: signedConfirm,
      });
      return receiveHallAction({
        path: VECTOR.path,
        key,
        nowSeconds: VECTOR.timestamp,
        request: new Request('https://hall.example', {
          method: 'POST',
          body,
          headers: {
            'Idempotency-Key': idempotencyKey,
            [OPS_ASSERTION_HEADER]: assertion,
            ...(confirmOnly ? { 'X-Edufest-Confirm-Only': '1' } : {}),
          },
        }),
        policy: { shards: new Set(['s2']), features: new Set() },
        claimNonce: async () => true,
        commit: async (_key, _digest, _value, lookup) => (lookup ? 404 : 200),
      });
    };
    expect(await invoke({ shard: 's2' }, false)).toBe(200);
    expect(await invoke({ shard: 's9' }, false)).toBe(403);
    expect(await invoke({ shard: 's2', extra: 1 }, false)).toBe(403);
    expect(await invoke({ shard: 's2' }, true)).toBe(404);
    expect(await invoke({ shard: 's2' }, true, false)).toBe(401);
  });

  it('keeps the Hall base path', () => {
    expect(
      hallUrl(new URL('https://showcase.ieeai.net/edufest'), '/api/ops/actions')
        .href
    ).toBe('https://showcase.ieeai.net/edufest/api/ops/actions');
    expect(
      hallUrl(new URL('https://hall.example/'), '/api/obs/health').pathname
    ).toBe('/api/obs/health');
  });
});

// Computed independently with node:crypto createHmac.
const EXPECTED =
  'v1.1796000000.AAAAAAAAAAAAAAAAAAAAAA.L50Dv-YQQzkMVNgueH6k04Xc_H8y08TXMFAmCT0mvTU';
