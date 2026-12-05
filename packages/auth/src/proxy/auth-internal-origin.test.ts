import { describe, expect, it } from 'vitest';
import { parseAuthInternalOrigin } from './auth-internal-origin';

describe('parseAuthInternalOrigin', () => {
  it('distinguishes an unset variable from an invalid configured value', () => {
    expect(parseAuthInternalOrigin(undefined)).toBeUndefined();
    expect(parseAuthInternalOrigin('')).toBeNull();
  });

  it.each([
    ['http://127.0.0.1:7809', 'http://127.0.0.1:7809'],
    ['https://LOCALHOST:8443/', 'https://localhost:8443'],
    ['http://[::1]', 'http://[::1]'],
    ['http://[0:0:0:0:0:0:0:1]:7809', 'http://[::1]:7809'],
  ])('accepts loopback origin %s', (input, origin) => {
    expect(parseAuthInternalOrigin(input)).toBe(origin);
  });

  it.each([
    'https://evil.example',
    'http://10.0.0.5:7809',
    'http://127.0.0.2',
    'http://localhost.evil.com',
    'http://localhost.',
    'http://127.0.0.1.',
    'http://2130706433',
    'http://0177.0.0.1',
    'http://0x7f000001',
    'http://127.1',
    'http://%6cocalhost',
    'http://localhoſt',
    'http://localhost@evil.example',
    'http://user:password@localhost',
    'http://[::2]',
    'http://[::ffff:7f00:1]',
    'http://::1',
    'http://localhost:65536',
    'http://localhost/path',
    'http://localhost?query',
    'http://localhost#fragment',
    'http://local\thost',
    'http://localhost\n',
    'ftp://localhost',
    '//localhost',
    'garbage',
  ])('rejects %j', (input) => {
    expect(parseAuthInternalOrigin(input)).toBeNull();
  });
});
