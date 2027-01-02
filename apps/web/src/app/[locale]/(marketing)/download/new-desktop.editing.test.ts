// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import {
  limitsOf,
  NEW_DESKTOP,
  NO_NEW_DESKTOP,
  parseNewest,
} from './new-desktop';
import { downloadMain } from './sections';

const fileOf = (version: string) =>
  `/desktop/download/${version}/Tuturuuu-macos-arm64.dmg`;

/** The page while the public list names this version. */
function pageFor(version: string, locale: 'en' | 'vi') {
  const visitor: Visitor = { detected: 'macos', architecture: 'arm64' };
  const offer = parseNewest('macos', {
    name: 'Tuturuuu',
    processor: 'arm64',
    macos: '13.0',
    version,
    files: {
      image: {
        name: 'Tuturuuu-macos-arm64.dmg',
        sha256: 'b'.repeat(64),
        size: 200 * 1024 * 1024,
      },
    },
  })!;
  const options = buildDownloadOptions(
    downloadCopy(locale),
    null,
    {
      ios: { store: null, betaUrl: null },
      android: { store: null, betaUrl: null },
    },
    { ios: null, android: null, desktop: null },
    visitor,
    {
      ...NO_NEW_DESKTOP,
      macos: { ...offer, limits: limitsOf(NEW_DESKTOP.macos!, version) },
    }
  );
  const html = downloadMain({ locale, ...visitor, options });
  const main = new DOMParser()
    .parseFromString(html.replaceAll('&nbsp;', ' '), 'text/html')
    .querySelector('main')!;
  const note = main.querySelector('#before-macos')!;
  return {
    text: main.textContent!,
    note: Array.from(note.querySelectorAll('p'), (el) => el.textContent ?? ''),
    links: Array.from(note.querySelectorAll('a'), (el) =>
      el.getAttribute('href')
    ),
    older: main.querySelector('.dl-fold')!.textContent!,
  };
}

describe.each(['en', 'vi'] as const)('Stable from 1.1.2 in %s', (locale) => {
  const app = messages[locale].desktop_download.new_desktop;
  const own = (text: string, version: string) =>
    text.replaceAll('{version}', version);
  // What is true only while records, memories and projects are read only.
  const readOnly = (version: string) => [
    own(app.native_memories, version),
    own(app.native_ai_keys, version),
    own(app.native_research_export, version),
    app.native_details,
    app.native_library,
    app.native_replaces,
    app.native_update,
    app.native_restore_previous,
  ];
  const editing = (version: string) => [
    own(app.native_keys_kept, version),
    own(app.native_restore_copy, version),
    own(app.native_tar_again, version),
    app.native_missing,
    app.native_replaces_both,
    app.native_update_both,
  ];

  it('says what 1.1.2 still lacks and nothing it can do by now', () => {
    const { text, note, older } = pageFor('1.1.2', locale);
    for (const sentence of readOnly('1.1.2'))
      expect(text).not.toContain(sentence);
    expect(text).not.toContain(own(app.lumen_tar, '1.1.2'));
    expect(text).not.toContain('{version}');
    // First how 1.1.0 and 1.1.1 update, then 1.0.
    expect(note.slice(0, 4)).toEqual([
      app.native_update_both,
      app.native_gaps,
      own(app.native_tar_again, '1.1.2'),
      own(app.native_keys_kept, '1.1.2'),
    ]);
    expect(note).toContain(app.native_missing);
    expect(older).toContain(app.native_replaces_both);
    expect(older).not.toContain(app.replaces);
  });

  it('leads from 1.1.2 back to 1.1.1, then to 1.0.0', () => {
    const { note, links, text } = pageFor('1.1.2', locale);
    expect(links).toEqual([
      `https://tuturuuu.com${fileOf('1.1.2')}`,
      fileOf('1.1.1'),
      fileOf('1.0.0'),
    ]);
    const steps = own(app.native_restore_copy, '1.1.2');
    expect(note.indexOf(steps)).toBeGreaterThan(-1);
    expect(note.indexOf(steps)).toBeLessThan(
      note.indexOf(app.native_restore_first)
    );
    expect(text).toContain(app.native_restore_copy_download);
    // The desktop app's own names for its setting and its menu.
    for (const name of {
      en: ['“Install updates” to “Ask first”', 'File → Go back to a copy'],
      vi: [
        '“Cài đặt bản cập nhật” thành “Hỏi trước”',
        'Tệp → Quay về bản sao trước',
      ],
    }[locale])
      expect(steps).toContain(name);
  });

  it('keeps the page for 1.1.1 until the list names 1.1.2', () => {
    const { text, links } = pageFor('1.1.1', locale);
    for (const sentence of readOnly('1.1.1')) expect(text).toContain(sentence);
    for (const sentence of editing('1.1.1'))
      expect(text).not.toContain(sentence);
    expect(links).toEqual([
      `https://tuturuuu.com${fileOf('1.1.1')}`,
      fileOf('1.1.0'),
      fileOf('1.0.0'),
    ]);
  });

  it('repeats nothing that was checked for 1.1.2 alone', () => {
    const { text, note, links } = pageFor('1.1.3', locale);
    for (const sentence of [
      ...readOnly('1.1.3'),
      ...editing('1.1.3').filter((text) => text !== app.native_replaces_both),
      own(app.lumen_tar, '1.1.3'),
    ])
      expect(text).not.toContain(sentence);
    expect(note[0]).toBe(app.native_gaps);
    expect(links).toEqual([`https://tuturuuu.com${fileOf('1.1.3')}`]);
  });
});
