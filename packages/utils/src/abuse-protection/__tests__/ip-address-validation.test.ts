import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractIPFromHeaders } from '../index';

describe('IP address validation', () => {
  // Validation runs through extractIPFromHeaders with a trusted forwarder.
  beforeEach(() => {
    vi.stubEnv('TRUSTED_PROXY', 'forwarded');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('IPv4 addresses', () => {
    it('should accept valid IPv4 addresses', () => {
      const validIPs = [
        '0.0.0.0',
        '192.168.1.1',
        '255.255.255.255',
        '10.0.0.1',
        '172.16.0.1',
      ];
      validIPs.forEach((ip) => {
        const headers = new Headers();
        headers.set('x-forwarded-for', ip);
        expect(extractIPFromHeaders(headers)).toBe(ip);
      });
    });

    it('should reject out-of-range IPv4 octets', () => {
      const headers = new Headers();
      headers.set('x-forwarded-for', '256.1.1.1');
      expect(extractIPFromHeaders(headers)).toBe('unknown');
    });
  });

  describe('IPv6 addresses', () => {
    it('should accept common IPv6 addresses', () => {
      const supportedIPs = [
        '::1',
        '2001:db8::1',
        'fe80::1',
        '::ffff:192.0.2.1',
      ];
      supportedIPs.forEach((ip) => {
        const headers = new Headers();
        headers.set('x-forwarded-for', ip);
        expect(extractIPFromHeaders(headers)).toBe(ip);
      });
    });
  });
});
