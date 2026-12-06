import { describe, expect, it } from 'vitest';
import { encodeBase64Url, parseKeySet } from './key-set';
import {
  HEADER_SIGNATURE,
  HEADER_TIMESTAMP,
  MAX_CLOCK_SKEW_MS,
  signRequestHeaders,
  verifyRequestAuth,
} from './request-auth';
import { NOW, randomKey } from './__tests__/harness';

const body = new TextEncoder().encode('{"a":1}');
const base = {
  method: 'POST',
  path: '/v1/mount-acceptance/sign',
  body,
  nowMs: NOW,
};

describe('caller authentication', () => {
  it('accepts the current key and, during rotation, the previous one', async () => {
    const current = randomKey();
    const previous = randomKey();
    const keys = parseKeySet(
      JSON.stringify({ current: current.text, previous: previous.text })
    );
    for (const key of [current, previous]) {
      const headers = new Headers(
        await signRequestHeaders({ key: key.bytes, ...base })
      );
      expect(await verifyRequestAuth({ ...base, headers, keys })).toEqual({
        ok: true,
      });
    }
  });

  it('refuses a wrong key, a changed body, path or method and a stale timestamp', async () => {
    const key = randomKey();
    const keys = parseKeySet(key.text);
    const good = await signRequestHeaders({ key: key.bytes, ...base });
    const verify = (
      change: Partial<Parameters<typeof verifyRequestAuth>[0]>,
      headers = good
    ) =>
      verifyRequestAuth({
        ...base,
        headers: new Headers(headers),
        keys,
        ...change,
      });
    expect(await verify({})).toEqual({ ok: true });
    const wrong = await signRequestHeaders({ key: randomKey().bytes, ...base });
    expect(await verify({}, wrong)).toEqual({
      ok: false,
      error: 'unauthenticated',
    });
    expect(
      await verify({ body: new TextEncoder().encode('{"a":2}') })
    ).toMatchObject({ ok: false });
    expect(await verify({ path: '/other' })).toMatchObject({ ok: false });
    expect(await verify({ method: 'PUT' })).toMatchObject({ ok: false });
    expect(await verify({ nowMs: NOW + MAX_CLOCK_SKEW_MS + 1 })).toMatchObject({
      ok: false,
    });
    expect(await verify({ nowMs: NOW - MAX_CLOCK_SKEW_MS - 1 })).toMatchObject({
      ok: false,
    });
    expect(await verify({ nowMs: NOW + MAX_CLOCK_SKEW_MS })).toEqual({
      ok: true,
    });
  });

  it('refuses missing, malformed and non-canonical headers', async () => {
    const key = randomKey();
    const keys = parseKeySet(key.text);
    const good = await signRequestHeaders({ key: key.bytes, ...base });
    const verify = (headers: Record<string, string>) =>
      verifyRequestAuth({ ...base, headers: new Headers(headers), keys });
    expect(await verify({})).toMatchObject({ ok: false });
    expect(
      await verify({ [HEADER_TIMESTAMP]: good[HEADER_TIMESTAMP] ?? '' })
    ).toMatchObject({ ok: false });
    expect(
      await verify({ [HEADER_SIGNATURE]: good[HEADER_SIGNATURE] ?? '' })
    ).toMatchObject({ ok: false });
    expect(
      await verify({
        ...good,
        [HEADER_SIGNATURE]: `${good[HEADER_SIGNATURE]}=`,
      })
    ).toMatchObject({ ok: false });
    expect(
      await verify({ ...good, [HEADER_SIGNATURE]: 'A'.repeat(43) })
    ).toMatchObject({ ok: false });
    expect(
      await verify({
        ...good,
        [HEADER_TIMESTAMP]: `0${good[HEADER_TIMESTAMP]}`,
      })
    ).toMatchObject({ ok: false });
  });

  it('answers misconfigured without a usable key set', async () => {
    const headers = new Headers(
      await signRequestHeaders({ key: randomKey().bytes, ...base })
    );
    expect(await verifyRequestAuth({ ...base, headers, keys: null })).toEqual({
      ok: false,
      error: 'misconfigured',
    });
  });
});

describe('caller key set', () => {
  it.each([
    undefined,
    null,
    '',
    'short',
    'A'.repeat(42),
    'A'.repeat(44),
    '{}',
    '{"current":"x"}',
    '[]',
    '{"previous":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}',
    '{"current":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","extra":1}',
    '{not json',
  ])('refuses %j', (raw) => {
    expect(parseKeySet(raw)).toBeNull();
  });

  it('refuses a non-canonical base64url key', () => {
    const key = randomKey();
    // The last character of a 32-byte value has two unused low bits; `B`
    // sets one of them.
    const bumped = `${key.text.slice(0, 42)}B`;
    expect(encodeBase64Url(new Uint8Array(32))).toHaveLength(43);
    expect(parseKeySet(bumped)).toBeNull();
  });
});
