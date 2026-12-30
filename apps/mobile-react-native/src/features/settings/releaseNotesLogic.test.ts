import {
  combineReleaseNotes,
  filterSafeReleaseLinks,
  isBookkeepingReleaseNote,
  parseReleaseNotesMarkdown,
  validateHttpsReleaseUrl,
} from './releaseNotesLogic';

describe('releaseNotesLogic', () => {
  test('filters merge and sync bookkeeping while preserving real product changes', () => {
    expect(
      isBookkeepingReleaseNote("Merge remote-tracking branch 'origin/main'")
    ).toBe(true);
    expect(
      isBookkeepingReleaseNote('Merge pull request #5424 from tutur3u/fix')
    ).toBe(true);
    expect(isBookkeepingReleaseNote('chore: sync main into production')).toBe(
      true
    );
    expect(isBookkeepingReleaseNote('merge duplicate contacts')).toBe(false);
    expect(isBookkeepingReleaseNote('feat(mobile): improve settings')).toBe(
      false
    );
  });

  test('parses published changelog markdown, strips developer links, and deduplicates', () => {
    const changelog = `# Changelog
## [0.11.0](https://example.com/compare) (2026-09-23)
### Features
* **mobile:** improve Mail ([#5424](https://example.com/pr)) ([abcdef0](https://example.com/commit))
* **mobile:** improve Mail ([#5424](https://example.com/pr))
* Merge remote-tracking branch 'origin/main'
## [0.10.1](https://example.com/compare) (2026-09-20)
### Bug Fixes
* **auth:** restore sessions ([123abcd](https://example.com/commit))
`;

    const releases = parseReleaseNotesMarkdown(changelog);
    expect(releases).toHaveLength(2);
    expect(releases[0]).toEqual({
      version: '0.11.0',
      date: '2026-09-23',
      changes: ['improve Mail'],
    });
    expect(releases[1]).toEqual({
      version: '0.10.1',
      date: '2026-09-20',
      changes: ['restore sessions'],
    });
  });

  test('combines published changelog with patch history and orders versions descending', () => {
    const changelog = `
## [0.21.0](https://example.com/compare) (2026-09-30)
* **mobile:** baseline fix
`;
    const combined = combineReleaseNotes(changelog, [
      {
        version: '0.21.0',
        date: '2026-10-01',
        changes: [
          "Merge remote-tracking branch 'origin/release-please--branches--production'",
          'follow-up polish',
        ],
      },
      {
        version: '0.21.2',
        date: '2026-10-03',
        changes: ['faster offline search'],
      },
    ]);

    expect(combined.map((item) => item.version)).toEqual(['0.21.2', '0.21.0']);
    expect(combined[1]?.date).toBe('2026-09-30');
    expect(combined[1]?.changes).toEqual(['baseline fix', 'follow-up polish']);
  });

  test('validates patch release dates without Date.parse, rejecting impossible calendar dates and accepting postgres timestamps', () => {
    const combined = combineReleaseNotes('', [
      {
        version: '0.22.0',
        date: '2026-02-30',
        changes: ['Should be dropped'],
      },
      {
        version: '0.22.1',
        date: '2026-04-12 10:00:00+00',
        changes: ['Valid postgres timestamp'],
      },
      {
        version: '0.22.2',
        date: '2026-04-13',
        changes: ['Valid date-only key'],
      },
    ]);

    expect(combined.map((item) => item.version)).toEqual(['0.22.2', '0.22.1']);
  });

  test('allows only checked https URLs for release note links', () => {
    expect(validateHttpsReleaseUrl('https://tuturuuu.com/changelog')).toBe(
      'https://tuturuuu.com/changelog'
    );
    expect(validateHttpsReleaseUrl('http://tuturuuu.com/changelog')).toBeNull();
    expect(validateHttpsReleaseUrl('javascript:alert(1)')).toBeNull();
    expect(validateHttpsReleaseUrl('data:text/html,<h1>x</h1>')).toBeNull();
    expect(validateHttpsReleaseUrl('/relative/path')).toBeNull();
    expect(
      validateHttpsReleaseUrl('https://user:pass@tuturuuu.com')
    ).toBeNull();

    const safe = filterSafeReleaseLinks([
      { label: 'Release post', url: 'https://tuturuuu.com/releases/1' },
      { label: 'Insecure HTTP', url: 'http://tuturuuu.com/releases/1' },
      { label: 'Script', url: 'javascript:alert(1)' },
      { label: '   ', url: 'https://tuturuuu.com/empty-label' },
    ]);
    expect(safe).toEqual([
      { label: 'Release post', url: 'https://tuturuuu.com/releases/1' },
    ]);
  });
});
