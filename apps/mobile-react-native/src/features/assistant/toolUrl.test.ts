import { resolveSafeToolUrl } from './toolUrl';

describe('resolveSafeToolUrl', () => {
  it('accepts public https URLs and returns normalized display host', () => {
    expect(resolveSafeToolUrl('https://tuturuuu.com/tasks')).toEqual({
      href: 'https://tuturuuu.com/tasks',
      host: 'tuturuuu.com',
    });
    expect(
      resolveSafeToolUrl('  HTTPS://Docs.Tuturuuu.com:443/guide  ')
    ).toEqual({
      href: 'HTTPS://Docs.Tuturuuu.com:443/guide',
      host: 'docs.tuturuuu.com',
    });
    expect(resolveSafeToolUrl('https://docs.tuturuuu.com:8443/guide')).toEqual({
      href: 'https://docs.tuturuuu.com:8443/guide',
      host: 'docs.tuturuuu.com:8443',
    });
    expect(resolveSafeToolUrl('https://93.184.216.34/page')).toEqual({
      href: 'https://93.184.216.34/page',
      host: '93.184.216.34',
    });
    expect(
      resolveSafeToolUrl('https://[2606:2800:220:1:248:1893:25c8:1946]/page')
    ).toEqual({
      href: 'https://[2606:2800:220:1:248:1893:25c8:1946]/page',
      host: '[2606:2800:220:1:248:1893:25c8:1946]',
    });
  });

  it('rejects non-https schemes, credentials, and malformed URLs', () => {
    const rejected = [
      null,
      undefined,
      '',
      '   ',
      'http://tuturuuu.com/tasks',
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,hello',
      'ftp://tuturuuu.com/file',
      '/relative/path',
      'https://user:pass@tuturuuu.com/tasks',
      'https://tuturuuu.com\\evil',
    ];
    for (const candidate of rejected) {
      expect(resolveSafeToolUrl(candidate)).toBeNull();
    }
  });

  it('rejects phone-network, private, loopback, link-local, CGNAT, and obfuscated IPv4 addresses', () => {
    const rejected = [
      'https://127.0.0.1/admin',
      'https://127.10.20.30/',
      'https://10.0.0.1/status',
      'https://172.16.0.1/',
      'https://172.31.255.254/',
      'https://192.168.1.1/router',
      'https://169.254.169.254/latest/meta-data',
      'https://100.64.0.1/',
      'https://0.0.0.0/',
      'https://224.0.0.1/',
      'https://255.255.255.255/',
      'https://2130706433/',
      'https://0x7f000001/',
      'https://0177.0.0.1/',
      'https://127.1/',
    ];
    for (const candidate of rejected) {
      expect(resolveSafeToolUrl(candidate)).toBeNull();
    }
  });

  it('rejects loopback, link-local, ULA, IPv4-mapped, NAT64, multicast, and invalid IPv6 addresses', () => {
    const rejected = [
      'https://[::1]/',
      'https://[::]/',
      'https://[fe80::1]/',
      'https://[fc00::1]/',
      'https://[fd12:3456:789a::1]/',
      'https://[::ffff:127.0.0.1]/',
      'https://[::ffff:192.168.1.1]/',
      'https://[::ffff:7f00:1]/',
      'https://[64:ff9b::192.168.1.1]/',
      'https://[ff02::1]/',
      'https://[2001:db8::1]/',
      'https://[2002:c0a8:0101::1]/',
      'https://[fe80::1%25en0]/',
      'https://[1::2::3]/',
    ];
    for (const candidate of rejected) {
      expect(resolveSafeToolUrl(candidate)).toBeNull();
    }
  });

  it('rejects localhost, single-label names, and local network suffixes', () => {
    const rejected = [
      'https://localhost/admin',
      'https://api.localhost/v1',
      'https://printer.local/',
      'https://box.localdomain/',
      'https://metadata.google.internal/',
      'https://router.home.arpa/',
      'https://nas.lan/',
      'https://server.home/',
      'https://app.corp/',
      'https://wiki.intranet/',
      'https://api.private/',
      'https://router/',
      'https://intranet/',
      'https://printer.\uFF4Cocal/',
      'https://tuturuuu.com.\u217Cocal/',
      'https://127.0.0.\uFF11/',
      'https://router.local./',
    ];
    for (const candidate of rejected) {
      expect(resolveSafeToolUrl(candidate)).toBeNull();
    }
  });
});
