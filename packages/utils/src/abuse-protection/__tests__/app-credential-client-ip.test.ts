import { describe, expect, it } from 'vitest';
import {
  CLOUDFLARE_ORIGIN_AUTH_HEADER,
  type ClientIpConfig,
  ORIGIN_WORKER_HEADER,
  resolveAppCredentialClientIp,
} from '../client-ip';
import { createOriginClientIpProof } from '../origin-ip-proof';

const VISITOR = '203.0.113.42';
const FORGED = '198.51.100.7';
const SECRET = 'synthetic-origin-key-for-app-credential-tests';
const NATIVE: ClientIpConfig = { mode: 'cloudflare', trustedHops: 1 };
const ORIGIN: ClientIpConfig = {
  mode: 'cloudflare-origin',
  trustedHops: 1,
  originAuthSecret: SECRET,
};

describe('resolveAppCredentialClientIp', () => {
  it('uses the Cloudflare visitor address and ignores caller forwarding claims', () => {
    const headers = new Headers({
      'cf-connecting-ip': VISITOR,
      'x-forwarded-for': FORGED,
      'x-real-ip': FORGED,
      'x-vercel-forwarded-for': FORGED,
      [ORIGIN_WORKER_HEADER]: 'tuturuuu.com',
    });
    expect(resolveAppCredentialClientIp(headers, NATIVE)).toBe(VISITOR);
    expect(
      resolveAppCredentialClientIp(headers, { ...NATIVE, mode: 'none' })
    ).toBe('unknown');
  });

  it.each(['104.22.222.49', '2a06:98c0:3600::103', FORGED])(
    'uses a shared source for a same-zone Worker with CF-Connecting-IP %s',
    (ip) => {
      const headers = new Headers({
        'cf-connecting-ip': ip,
        'cf-worker': 'tuturuuu.com',
      });
      expect(resolveAppCredentialClientIp(headers, NATIVE)).toBe('unknown');
    }
  );

  it('uses the shared source for unlabelled Cloudflare egress', () => {
    expect(
      resolveAppCredentialClientIp(
        new Headers({ 'cf-connecting-ip': '104.22.222.49' }),
        NATIVE
      )
    ).toBe('unknown');
  });

  it('requires a valid origin HMAC and carries upstream Worker provenance', () => {
    const headers = new Headers({
      'cf-worker': 'tuturuuu.com',
      'cf-connecting-ip': FORGED,
      'x-forwarded-for': FORGED,
      'x-vercel-forwarded-for': FORGED,
    });
    expect(resolveAppCredentialClientIp(headers, ORIGIN)).toBe('unknown');
    headers.set(CLOUDFLARE_ORIGIN_AUTH_HEADER, SECRET);
    expect(resolveAppCredentialClientIp(headers, ORIGIN)).toBe('unknown');
    const proof = createOriginClientIpProof({ ip: VISITOR, secret: SECRET })!;
    headers.set(CLOUDFLARE_ORIGIN_AUTH_HEADER, proof.replace(VISITOR, FORGED));
    expect(resolveAppCredentialClientIp(headers, ORIGIN)).toBe('unknown');
    headers.set(CLOUDFLARE_ORIGIN_AUTH_HEADER, proof);
    expect(resolveAppCredentialClientIp(headers, ORIGIN)).toBe(VISITOR);
    headers.set(ORIGIN_WORKER_HEADER, 'tuturuuu.com');
    expect(resolveAppCredentialClientIp(headers, ORIGIN)).toBe('unknown');
  });
});
