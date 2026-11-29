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

  it('does not treat public DNS suffixes as tailnet or staging hosts', () => {
    const title =
      'sample.ts.network web.tutur3u.company apps.tutur3u.community';
    const rules = scanPublicSafety({ type: 'doc' }, undefined, { title }).map(
      (finding) => finding.rule
    );
    expect(rules).not.toContain('tailnet hostname');
    expect(rules).not.toContain('staging host');
  });
});
