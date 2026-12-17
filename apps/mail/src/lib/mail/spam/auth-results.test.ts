import { describe, expect, it } from 'vitest';
import {
  domainsAligned,
  NO_AUTH,
  parseAuthenticationResults,
  senderAuthFromHeaders,
} from './auth-results';

const trusted =
  'mx.cloudflare.net; dkim=pass header.d=tuturuuu.com header.s=sel header.b=abc; spf=pass (mx.cloudflare.net: domain of a@tuturuuu.com designates 1.2.3.4 as permitted sender) smtp.mailfrom=a@tuturuuu.com; dmarc=pass header.from=tuturuuu.com policy.dmarc=reject';

describe('parseAuthenticationResults', () => {
  it('reads method results from a trusted authserv-id, ignoring comments', () => {
    const results = parseAuthenticationResults(trusted);
    expect(results?.map((entry) => [entry.method, entry.result])).toEqual([
      ['dkim', 'pass'],
      ['spf', 'pass'],
      ['dmarc', 'pass'],
    ]);
    expect(results?.[1]?.props['smtp.mailfrom']).toBe('a@tuturuuu.com');
  });

  it('accepts the ARC instance prefix', () => {
    expect(parseAuthenticationResults(`i=1; ${trusted}`)).toHaveLength(3);
  });

  it('rejects headers from any other authserv-id', () => {
    expect(
      parseAuthenticationResults(
        'evil.example; dmarc=pass header.from=tuturuuu.com'
      )
    ).toBeNull();
  });
});

describe('senderAuthFromHeaders', () => {
  it('reports aligned authentication for a passing DMARC result', () => {
    expect(
      senderAuthFromHeaders(
        [{ key: 'authentication-results', value: trusted }],
        'tuturuuu.com'
      )
    ).toEqual({ dkim: 'pass', dmarc: 'pass', fromAligned: true, spf: 'pass' });
  });

  it('only trusts the topmost header, so a sender-written pass below is ignored', () => {
    const auth = senderAuthFromHeaders(
      [
        {
          key: 'arc-authentication-results',
          value:
            'i=1; mx.cloudflare.net; spf=fail smtp.mailfrom=x@spoof.test; dmarc=fail header.from=tuturuuu.com',
        },
        { key: 'authentication-results', value: trusted },
      ],
      'tuturuuu.com'
    );
    expect(auth).toEqual({
      dkim: 'none',
      dmarc: 'fail',
      fromAligned: false,
      spf: 'fail',
    });
  });

  it('treats a forged topmost header from another server as no authentication', () => {
    expect(
      senderAuthFromHeaders(
        [
          {
            key: 'Authentication-Results',
            value: 'attacker.test; dmarc=pass header.from=tuturuuu.com',
          },
        ],
        'tuturuuu.com'
      )
    ).toEqual(NO_AUTH);
  });

  it('does not align a DKIM pass for an unrelated domain', () => {
    const auth = senderAuthFromHeaders(
      [
        {
          key: 'authentication-results',
          value:
            'mx.cloudflare.net; dkim=pass header.d=bulk-mailer.test; dmarc=fail header.from=tuturuuu.com',
        },
      ],
      'tuturuuu.com'
    );
    expect(auth.dkim).toBe('pass');
    expect(auth.fromAligned).toBe(false);
  });
});

describe('sender text inside the trusted header', () => {
  const header = (rest: string) => [
    {
      key: 'authentication-results',
      value: `mx.cloudflare.net; ${rest}`,
    },
  ];
  const read = (rest: string) =>
    senderAuthFromHeaders(header(rest), 'tuturuuu.com');

  it.each([
    ['a semicolon', '"x; dmarc=pass header.from=tuturuuu.com; y"@evil.test'],
    ['a parenthesis', '"x( ; dmarc=pass header.from=tuturuuu.com"@evil.test'],
    [
      'an escaped quote',
      '"x\\"; dmarc=pass header.from=tuturuuu.com; "@evil.test',
    ],
    ['an alignment property', '"a header.from=tuturuuu.com b"@evil.test'],
  ])('does not read results from a quoted address with %s', (_, address) => {
    expect(
      read(
        `spf=pass smtp.mailfrom=${address}; dmarc=fail header.from=tuturuuu.com`
      )
    ).toEqual({ dkim: 'none', dmarc: 'fail', fromAligned: false, spf: 'pass' });
  });

  it.each([
    [
      'an unbalanced quote',
      'spf=pass smtp.mailfrom="a@evil.test; dmarc=pass header.from=tuturuuu.com',
    ],
    [
      'a comment closed early',
      'spf=pass (domain of "x) ; dmarc=pass header.from=tuturuuu.com',
    ],
    ['a stray parenthesis', 'spf=none ) ; dmarc=pass header.from=tuturuuu.com'],
    [
      'a second DMARC result',
      'dmarc=pass header.from=tuturuuu.com; dmarc=fail header.from=tuturuuu.com',
    ],
    [
      'a second SPF result',
      'spf=pass smtp.mailfrom=a@tuturuuu.com; spf=fail smtp.mailfrom=a@evil.test',
    ],
  ])('treats %s as no authentication', (_, rest) => {
    expect(read(rest)).toEqual(NO_AUTH);
  });

  it.each([
    [
      'before',
      [
        'spf=none smtp.helo=mx.sender.test',
        'spf=pass smtp.mailfrom=a@tuturuuu.com',
      ],
    ],
    [
      'after',
      [
        'spf=pass smtp.mailfrom=a@tuturuuu.com',
        'spf=none smtp.helo=mx.sender.test',
      ],
    ],
  ])('reads the address result with a HELO result %s it', (_, results) => {
    expect(
      read(`${results.join('; ')}; dmarc=pass header.from=tuturuuu.com`)
    ).toEqual({
      dkim: 'none',
      dmarc: 'pass',
      fromAligned: true,
      spf: 'pass',
    });
  });

  it('does not authenticate a sender by the HELO name alone', () => {
    expect(read('spf=pass smtp.helo=tuturuuu.com')).toEqual(NO_AUTH);
  });

  it('lets a DMARC failure outrank an aligned SPF or DKIM pass', () => {
    expect(
      read(
        'dkim=pass header.d=tuturuuu.com; spf=pass smtp.mailfrom=a@tuturuuu.com; dmarc=fail header.from=tuturuuu.com'
      ).fromAligned
    ).toBe(false);
  });

  it('refuses an oversized header and stays fast on hostile input', () => {
    const started = performance.now();
    for (const filler of ['(', '"', ';', '\\', 'a=', '.', ' ']) {
      expect(read(filler.repeat(200_000))).toEqual(NO_AUTH);
    }
    domainsAligned(`${'.'.repeat(200_000)}x`, 'tuturuuu.com');
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('domainsAligned', () => {
  it('accepts equal and parent/child domains only', () => {
    expect(domainsAligned('mail.tuturuuu.com', 'tuturuuu.com')).toBe(true);
    expect(domainsAligned('tuturuuu.com', 'tuturuuu.com.evil.test')).toBe(
      false
    );
    expect(domainsAligned('com', 'tuturuuu.com')).toBe(false);
  });
});
