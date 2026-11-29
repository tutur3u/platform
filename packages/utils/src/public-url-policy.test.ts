import { describe, expect, it } from 'vitest';
import { PRODUCTION_INTERNAL_APP_DOMAINS } from './internal-domain-entries';
import { PLATFORM_HOSTNAME_ZONES } from './managed-project-hostnames';
import {
  isBlockedLocalHostname,
  isIpLiteral,
  isPlatformHostname,
  isPrivateOrReservedIp,
  normalizeHostname,
  normalizeIpLiteral,
  parseIpv4Octets,
  parseIpv6Words,
} from './public-url-policy';
import {
  KNOWN_PLATFORM_APEXES,
  RESERVED_WORKSPACE_DOMAIN_ZONES,
} from './workspace-domain-hostnames';

const platformZones = [
  ...PLATFORM_HOSTNAME_ZONES,
  ...KNOWN_PLATFORM_APEXES,
  ...RESERVED_WORKSPACE_DOMAIN_ZONES,
];
const configuredPlatformHosts = [
  ...platformZones,
  ...PRODUCTION_INTERNAL_APP_DOMAINS.map(({ url }) => new URL(url).hostname),
];

describe('public-url-policy', () => {
  it.each([...new Set(configuredPlatformHosts)])(
    'blocks configured platform hostname %s',
    (hostname) => expect(isPlatformHostname(hostname)).toBe(true)
  );

  it.each(['tutur3u.com', 'ttr.gg', 'nova.ai.vn'])(
    'matches %s on DNS label boundaries',
    (hostname) => {
      expect(isPlatformHostname(`App.${hostname.toUpperCase()}.`)).toBe(true);
      expect(isPlatformHostname(`other-${hostname}`)).toBe(false);
      expect(isPlatformHostname(`${hostname}.example.org`)).toBe(false);
    }
  );

  it.each([
    ['example.com', 'example.com'],
    ['example.com.', 'example.com'],
    ['example.com...', 'example.com'],
    ['...', ''],
    ['', ''],
    ['EXAMPLE.COM', 'example.com'],
    ['api..example.com...', 'api..example.com'],
  ])('normalizes hostname %j to %j', (hostname, expected) => {
    expect(normalizeHostname(hostname)).toBe(expected);
  });

  it('preserves a long run of non-trailing dots within the timing budget', () => {
    const hostname = `${'.'.repeat(100_000)}x`;
    const durations = Array.from({ length: 5 }, () => {
      const start = performance.now();
      const normalized = normalizeHostname(hostname);
      const duration = performance.now() - start;
      expect(normalized).toBe(hostname);
      return duration;
    });

    durations.sort((a, b) => a - b);
    expect(durations[2]).toBeLessThan(50);
  });

  it.each([
    '0.0.0.0',
    '0.1.2.3',
    '10.0.0.1',
    '10.255.255.255',
    '100.64.0.1',
    '100.127.255.254',
    '127.0.0.1',
    '127.255.255.254',
    '169.254.169.254',
    '169.254.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.0.1',
    '192.168.255.254',
    '198.18.0.1',
    '198.19.255.254',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '240.0.0.1',
    '255.255.255.255',
    // Non-canonical numeric IPv4 forms
    '2130706433',
    '0x7f000001',
    '0177.0.0.1',
    '127.1',
    '0',
    '0x0a000001',
    '0251.0376.0251.0376',
    '2852039166',
    // IPv6 loopback, unspecified, link-local, ULA, site-local, multicast, reserved
    '::',
    '[::]',
    '0:0:0:0:0:0:0:0',
    '0000:0000:0000:0000:0000:0000:0000:0000',
    '::1',
    '[::1]',
    '0:0:0:0:0:0:0:1',
    '0000:0000:0000:0000:0000:0000:0000:0001',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    '[fe80::1%lo0]',
    '::1%lo0',
    'fec0::1',
    'ff02::1',
    'ff00::1',
    '100::1',
    '2001:db8::1',
    '2001:0db8:0000:0000:0000:0000:0000:0001',
    '2001:0::1',
    '2001:2::1',
    '2001:10::1',
    '2001:20::1',
    '2002:7f00:1::',
    // IPv4-mapped, IPv4-compatible, IPv4-translated, NAT64
    '::ffff:127.0.0.1',
    '[::ffff:7f00:1]',
    '0:0:0:0:0:ffff:127.0.0.1',
    '0000:0000:0000:0000:0000:ffff:7f00:0001',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '::ffff:10.0.0.1',
    '::ffff:0:0',
    '::ffff:0:127.0.0.1',
    '::127.0.0.1',
    '::7f00:1',
    '64:ff9b::127.0.0.1',
    '64:ff9b::7f00:1',
    '64:ff9b::a00:1',
    '64:ff9b::',
    '64:ff9b:1::808:808',
  ])('blocks non-public address %s', (address) => {
    expect(isPrivateOrReservedIp(address)).toBe(true);
    expect(
      isPrivateOrReservedIp(address, {
        allowMappedPublicIpv4: true,
        allowNat64PublicIpv4: true,
      })
    ).toBe(true);
  });

  it.each([
    '1.1.1.1',
    '8.8.8.8',
    '93.184.216.34',
    '172.15.255.254',
    '172.32.0.1',
    '100.63.255.254',
    '100.128.0.1',
    '2606:4700:4700::1111',
    '[2606:4700:4700::1111]',
    '2001:4860:4860::8888',
  ])('allows globally routable address %s', (address) => {
    expect(isPrivateOrReservedIp(address, { failClosedOnNonIp: true })).toBe(
      false
    );
  });

  it('respects opt-in allowances for public mapped IPv4, NAT64, and protocol anycast', () => {
    expect(isPrivateOrReservedIp('::ffff:93.184.216.34')).toBe(true);
    expect(
      isPrivateOrReservedIp('::ffff:93.184.216.34', {
        allowMappedPublicIpv4: true,
      })
    ).toBe(false);
    expect(isPrivateOrReservedIp('64:ff9b::808:808')).toBe(true);
    expect(
      isPrivateOrReservedIp('64:ff9b::808:808', {
        allowNat64PublicIpv4: true,
      })
    ).toBe(false);
    expect(isPrivateOrReservedIp('192.0.0.9')).toBe(true);
    expect(
      isPrivateOrReservedIp('192.0.0.9', { allowProtocolAnycast: true })
    ).toBe(false);
  });

  it('supports fail-closed vs hostname-passthrough on non-IP strings', () => {
    expect(isPrivateOrReservedIp('example.com')).toBe(false);
    expect(
      isPrivateOrReservedIp('example.com', { failClosedOnNonIp: true })
    ).toBe(true);
    expect(isPrivateOrReservedIp('', { failClosedOnNonIp: true })).toBe(true);
    expect(
      isPrivateOrReservedIp('256.0.0.1', { failClosedOnNonIp: true })
    ).toBe(true);
  });

  it.each([
    'localhost',
    'LOCALHOST',
    'localhost.',
    'localhost..',
    'sub.localhost',
    'sub.localhost.',
    'localhost.localdomain',
    'localhost.localdomain.',
    'printer.local',
    'printer.local.',
    'metadata.google.internal',
    'metadata.google.internal.',
    'router.lan',
    'router.home.arpa',
    '',
  ])('blocks local or internal hostname %s', (hostname) => {
    expect(isBlockedLocalHostname(hostname)).toBe(true);
  });

  it.each([
    'example.com',
    'api.crossref.org',
    'xn--bcher-kva.example',
    'local.example.com',
    'internal.example.org',
  ])('allows public hostname %s', (hostname) => {
    expect(isBlockedLocalHostname(hostname)).toBe(false);
  });

  it('parses IPv4, IPv6, and literal detection accurately', () => {
    expect(normalizeIpLiteral(' [::1] ')).toBe('::1');
    expect(normalizeHostname('Example.COM.')).toBe('example.com');
    expect(parseIpv4Octets('0177.0.0.1')).toEqual([127, 0, 0, 1]);
    expect(parseIpv4Octets('2130706433')).toEqual([127, 0, 0, 1]);
    expect(parseIpv4Octets('0x7f000001')).toEqual([127, 0, 0, 1]);
    expect(parseIpv4Octets('127.1')).toEqual([127, 0, 0, 1]);
    expect(parseIpv4Octets('example.com')).toBeNull();
    expect(parseIpv6Words('0:0:0:0:0:0:0:1')).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(parseIpv6Words('::ffff:127.0.0.1')).toEqual([
      0, 0, 0, 0, 0, 0xffff, 0x7f00, 0x0001,
    ]);
    expect(parseIpv6Words('not::valid::ipv6')).toBeNull();
    expect(isIpLiteral('127.0.0.1')).toBe(true);
    expect(isIpLiteral('[::1]')).toBe(true);
    expect(isIpLiteral('2130706433')).toBe(true);
    expect(isIpLiteral('example.com')).toBe(false);
  });
});
