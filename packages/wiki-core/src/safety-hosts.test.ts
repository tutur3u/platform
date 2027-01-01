import { describe, expect, it } from 'vitest';
import { scanPublicSafety } from './safety';

describe('public Wiki hostname checks', () => {
  it.each([
    ['uppercase tailnet URL', 'tailnet hostname', 'https://sample.TS.NET/path'],
    ['canonical staging URL', 'staging host', 'https://web.tutur3u.com:443/'],
    ['descendant of a staging host', 'staging host', 'sample.web.tutur3u.com'],
    ['dotted staging host', 'staging host', 'sample.staging.tutur3u.com.'],
    ['hyphenated staging host', 'staging host', 'sample-staging.tutur3u.com'],
  ])('detects %s', (_label, rule, title) => {
    expect(
      scanPublicSafety({ type: 'doc' }, undefined, { title })
    ).toContainEqual({
      rule,
      location: 'title',
    });
  });

  it('keeps intentional DNS lookalike fixes', () => {
    // Each row was a match with the legacy word-boundary patterns.
    const lookalikeFixes = [
      { title: 'sample.ts.net.work', legacyRule: 'tailnet hostname' },
      { title: 'web.tutur3u.com.company', legacyRule: 'staging host' },
      { title: 'apps.tutur3u.com.community', legacyRule: 'staging host' },
      {
        title: 'sample-staging.tutur3u.com.company',
        legacyRule: 'staging host',
      },
    ];
    expect(
      detectHosts(
        'sample.ts.network web.tutur3u.company apps.tutur3u.community'
      )
    ).toEqual([]);
    for (const { title, legacyRule } of lookalikeFixes) {
      expect(detectHosts(title), title).not.toContain(legacyRule);
    }
  });

  // Keep the seeded sequence intact, with one long prefix per independent case.
  const batchSize = 500;
  function generatedTexts() {
    let state = 0x6f4a0c1d;
    function pick<T>(options: readonly T[]): T {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return options[(state >>> 8) % options.length]!;
    }

    const hosts = [
      'sample.ts.net',
      '.ts.net',
      'ts.net',
      'sample.ts.network',
      'sample.ts.net.invalid',
      'web.tutur3u.com',
      'calendar.tutur3u.com',
      'contacts.tutur3u.com',
      'finance.tutur3u.com',
      'meet.tutur3u.com',
      'mail.tutur3u.com',
      'apps.tutur3u.com',
      'tutur3u.com',
      'staging.tutur3u.com',
      'sample.staging.tutur3u.com',
      'sample-staging.tutur3u.com',
      'sample.web.tutur3u.com',
      'sampleweb.tutur3u.com',
      'web.tutur3u.company',
      'apps.tutur3u.community',
      'example.com',
      'ｗｅｂ．ｔｕｔｕｒ３ｕ．ｃｏｍ',
    ];
    function fragment() {
      const host = pick(hosts);
      const cased = Array.from(host, (char) =>
        pick([char, char.toUpperCase()])
      ).join('');
      return [
        pick(['', '.', '-', 'https://', 'a:b ', 'é', 'ı']),
        cased,
        pick(['', '.', '..', '...', '...', ':443', '.other', '-other']),
        pick(['', '/path', '?key=value', 'é', 'ı']),
      ].join('');
    }

    return Array.from({ length: 6_000 }, (_, index) => {
      const left = fragment();
      const right = fragment();
      return index % batchSize === 0
        ? pick(['a:b ', 'ab.cd ', '...:', 'a.b-']).repeat(100_000) +
            ' ' +
            left +
            ' ' +
            right
        : index % 3 === 0
          ? left + pick([' ', ':', '\n', '/', '_', '.', '-']) + right
          : left;
    });
  }
  const texts = generatedTexts();
  for (let start = 0; start < texts.length; start += batchSize) {
    const inputs = texts.slice(start, start + batchSize);
    it(`matches the pinned host rules for generated texts ${start}–${start + batchSize - 1}`, () => {
      expect(inputs).toHaveLength(batchSize);
      for (const [offset, input] of inputs.entries()) {
        const index = start + offset;
        const normalized = input.normalize('NFKC').replace(/\p{Cf}/gu, '');
        expect(detectHosts(input), `generated text ${index}`).toEqual(
          pinnedHostRules
            .filter(([, rule]) => rule.test(normalized))
            .map(([label]) => label)
        );
      }
    });
  }
});

function detectHosts(title: string) {
  return scanPublicSafety({ type: 'doc' }, undefined, { title })
    .map(({ rule }) => rule)
    .filter((rule) => rule === 'tailnet hostname' || rule === 'staging host');
}

// Reference implementation from the pinned public safety rules.
function pinnedHostRule(matches: (host: string) => boolean) {
  return {
    test(source: string) {
      for (const [token] of source.matchAll(/[a-z0-9.-]+/gi)) {
        const host = token.toLowerCase().replace(/(?<!\.)\.+$/, '');
        if (matches(host)) return true;
      }
      return false;
    },
  };
}

const pinnedStagingHosts = [
  'web',
  'calendar',
  'contacts',
  'finance',
  'meet',
  'mail',
  'apps',
].map((app) => `${app}.tutur3u.com`);

const pinnedHostRules = [
  ['tailnet hostname', pinnedHostRule((host) => host.endsWith('.ts.net'))],
  [
    'staging host',
    pinnedHostRule(
      (host) =>
        pinnedStagingHosts.some(
          (parent) => host === parent || host.endsWith(`.${parent}`)
        ) ||
        host.endsWith('.staging.tutur3u.com') ||
        host.endsWith('-staging.tutur3u.com')
    ),
  ],
] as const;
