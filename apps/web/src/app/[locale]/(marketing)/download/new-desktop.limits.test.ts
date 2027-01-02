// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import {
  limitsIn,
  NEW_DESKTOP,
  type NewDesktopLimit,
  type NewDesktopPackage,
  type NewDesktopSystem,
  NO_NEW_DESKTOP,
} from './new-desktop';
import { downloadMain } from './sections';

type Limits = readonly NewDesktopLimit[];

// The sentences that fit each system.
const anywhere: Limits = [
  'beta',
  'no_updates',
  'no_account',
  'sign_in',
  'no_ai_keys',
  'lumen_samples',
  'lumen_cloud',
  'lumen_tar',
  'native_details',
  'native_library',
  'memories_read_only',
  'no_tar_export',
];
const onPc: Limits = [
  ...anywhere,
  'earlier_beta',
  'no_lumen',
  'lumen_not_encrypted',
  'lumen_link_computer',
];
const fitting = {
  macosIntel: [...anywhere, 'lumen_data', 'lumen_link'],
  windows: [...onPc, 'unsigned'],
  linux: [...onPc, 'password_store', 'password_store_required'],
} satisfies Partial<Record<NewDesktopSystem, Limits>>;
const others = ['macosIntel', 'windows', 'linux'] as const;

/** The text a visitor on that system reads while only its app is offered. */
function textFor(
  system: NewDesktopSystem,
  limits: Limits,
  locale: 'en' | 'vi'
) {
  const onMac = system === 'macos' || system === 'macosIntel';
  const visitor: Visitor = {
    detected: onMac ? 'macos' : system,
    architecture: system === 'macos' ? 'arm64' : 'x64',
  };
  const item: NewDesktopPackage = {
    app: 'Tuturuuu',
    version: '9.8.7',
    url: 'https://example.com/file',
    size: 200 * 1024 * 1024,
    sha256: 'b'.repeat(64),
    minimumOs: '13',
    limits,
  };
  const options = buildDownloadOptions(
    downloadCopy(locale),
    null,
    {
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: null },
    },
    { ios: null, android: null, desktop: null },
    visitor,
    { ...NO_NEW_DESKTOP, [system]: item }
  );
  const html = downloadMain({ locale, ...visitor, options });
  return (
    new DOMParser().parseFromString(html.replaceAll('&nbsp;', ' '), 'text/html')
      .body.textContent ?? ''
  );
}

describe.each(['en', 'vi'] as const)('the sentences in %s', (locale) => {
  const copy = messages[locale].desktop_download;
  const { before, new_desktop: app } = copy;
  // `native_details` also covers memories, which have a sentence of their own.
  const inNote: Partial<Record<NewDesktopLimit, string>> = {
    lumen_link: before.lm_link,
    lumen_link_computer: before.lm_link_computer,
    lumen_samples: before.lumen_samples,
    lumen_tar: before.lumen_tar,
    memories_read_only: before.missing_memories,
    native_details: before.missing_projects,
    native_library: before.missing_skills,
    no_ai_keys: before.missing_keys,
    no_lumen: before.missing_lumen,
    no_tar_export: before.missing_research,
    no_updates: before.missing_updates,
    password_store_required: before.password_store,
  };
  const sentence = (limit: NewDesktopLimit) => {
    if (limit === 'beta') return '9.8.7 beta';
    if (limit === 'no_account') return copy.lead.no_account;
    if (limit === 'sign_in') return copy.sign_in.title;
    if (limit === 'unsigned') return copy.windows.unsigned;
    const text = inNote[limit] ?? app[limit as keyof typeof app];
    return text.replaceAll('**', '').replace('{version}', '9.8.7');
  };

  it.each(others)('for %s show alone, together and only then', (system) => {
    const limits = fitting[system];
    const all = textFor(system, limits, locale);
    const none = textFor(system, [], locale);
    for (const limit of limits) {
      const text = sentence(limit);
      expect(textFor(system, [limit], locale), limit).toContain(text);
      expect(all, limit).toContain(text);
      expect(none, limit).not.toContain(text);
    }
  });

  it.each(['macos', ...others] as const)(
    'keep the sign-in for %s apart from the use without an account',
    (system) => {
      expect(textFor(system, ['sign_in'], locale)).not.toContain(
        copy.lead.no_account
      );
      expect(textFor(system, ['no_account'], locale)).not.toContain(
        copy.sign_in.title
      );
    }
  );
});

describe('the limits the page ships', () => {
  it('say that Apple silicon needs no account and has no sign-in yet', () => {
    const item = NEW_DESKTOP.macos;
    expect(item?.limits).toEqual(
      expect.arrayContaining(['no_account', 'sign_in'])
    );
  });

  it('let the list for Intel name what fits there', () => {
    const item = NEW_DESKTOP.macosIntel;
    if (item && 'named' in item)
      expect([...item.named].sort()).toEqual([...fitting.macosIntel].sort());
  });

  it.each(others)('fit %s when its version is named in full', (system) => {
    const item = NEW_DESKTOP[system];
    if (!item || 'named' in item) return;
    expect(item.url).toMatch(
      /^https:\/\/github\.com\/tutur3u\/platform\/releases\/download\/[\w.-]+\/[\w.-]+$/
    );
    // The page finds the earlier app by this kind of tag.
    expect(item.url).not.toContain('/download/desktop-v');
    expect(item.url).toContain(item.version);
    expect(item.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(item.size).toBeGreaterThan(1024 * 1024);
    expect(fitting[system]).toEqual(expect.arrayContaining([...item.limits]));
    expect(new Set(item.limits).size).toBe(item.limits.length);
  });
});

describe('the limits a list names', () => {
  const item = {
    newest: true,
    named: ['beta', 'sign_in', 'no_updates'],
  } as const;

  it('come in the order of the page', () => {
    expect(limitsIn(item, { limits: ['no_updates', 'beta'] })).toEqual([
      'beta',
      'no_updates',
    ]);
    expect(limitsIn(item, { limits: [] })).toEqual([]);
  });

  it.each([
    ['no field', {}],
    ['text', { limits: 'beta' }],
    ['a sentence of another system', { limits: ['beta', 'unsigned'] }],
    ['an unknown name', { limits: ['toString'] }],
    ['another value', { limits: [null] }],
    ['a name twice', { limits: ['beta', 'beta'] }],
  ])('are refused with %s', (_, value) => {
    expect(() => limitsIn(item, value)).toThrow();
  });
});
