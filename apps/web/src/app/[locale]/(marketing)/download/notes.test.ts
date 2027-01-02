// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { buildDownloadOptions, type Visitor } from './build-download-options';
import { downloadCopy, messages } from './copy';
import {
  limitsOf,
  NEW_DESKTOP,
  NEW_DESKTOP_SYSTEMS,
  type NewDesktopLimit,
  type NewDesktopSystem,
  NO_NEW_DESKTOP,
  parseNewest,
} from './new-desktop';
import { OPEN_POINTS } from './notes';
import { downloadMain } from './sections';

const fileOf = (version: string) =>
  `/desktop/download/${version}/Tuturuuu-macos-arm64.dmg`;
const newest = (version: string) => `https://tuturuuu.com${fileOf(version)}`;
const textsIn = (el: Element, selector: string) =>
  Array.from(el.querySelectorAll(selector), (item) => item.textContent ?? '');
const linksIn = (el: Element) =>
  Array.from(el.querySelectorAll('a'), (link) => link.getAttribute('href'));

/** The page while this version is offered for one system. */
function pageFor(
  version: string,
  locale: 'en' | 'vi',
  system: NewDesktopSystem = 'macos',
  limits: readonly NewDesktopLimit[] = limitsOf(NEW_DESKTOP.macos!, version)
) {
  const onMac = system === 'macos' || system === 'macosIntel';
  const visitor: Visitor = {
    detected: onMac ? 'macos' : system,
    architecture: system === 'macos' ? 'arm64' : 'x64',
  };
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
    { ...NO_NEW_DESKTOP, [system]: { ...offer, limits } }
  );
  const html = downloadMain({ locale, ...visitor, options });
  const main = new DOMParser()
    .parseFromString(html.replaceAll('&nbsp;', ' '), 'text/html')
    .querySelector('main')!;
  const note = main.querySelector(`#before-${system}`)!;
  return {
    main,
    note,
    open: textsIn(note, ':scope>ul>li'),
    folds: Array.from(note.querySelectorAll('details'), (fold) => ({
      id: fold.id,
      title: fold.querySelector('summary')!.textContent,
      texts: textsIn(fold, 'li'),
      links: linksIn(fold),
    })),
  };
}

const withoutSubtasks = ['1.1.0', '1.1.1'];

describe.each(['en', 'vi'] as const)('before you install in %s', (locale) => {
  const copy = messages[locale].desktop_download;
  const { before } = copy;
  type Key = keyof typeof before;
  const say = (version: string, ...keys: Key[]) =>
    keys.map((key) =>
      before[key].replaceAll('**', '').replaceAll('{version}', version)
    );
  const fold = (id: string, title: Key, texts: string[], links: string[]) => ({
    id: `before-macos-${id}`,
    title: `${before[title]} · Mac`,
    texts,
    links,
  });
  const older = (version: string) =>
    copy.new_desktop.native_restore_download.replace('{version}', version);
  const update = (version: string, ...from: Key[]) =>
    fold(
      'update',
      'title_update',
      [
        ...say(version, 'kept', ...from, 'step_quit'),
        copy.download_for.replace('{platform}', 'Mac'),
        ...say(version, 'step_replace'),
      ],
      [newest(version)]
    );
  const back = (version: string, had: string, ...texts: string[]) => ({
    ...fold(
      `back-${version.replaceAll('.', '-')}`,
      'title_back',
      [...say(had, 'back_only'), ...texts],
      [fileOf(version)]
    ),
    title: `${say(version, 'title_back')} · Mac`,
  });
  const backToFirst = back(
    '1.0.0',
    '1.0',
    ...say('1.0.0', 'step_copy_first'),
    `${before.step_reinstall} ${older('1.0.0')}`
  );
  const readOnlyGaps = [
    'missing_projects',
    'missing_records_only',
    'missing_library',
    'missing_sources',
    'missing_research',
    'missing_datasets',
    'missing_autopilot',
    'missing_skills',
    'missing_lumen_data',
  ] as const;

  it('says for 1.1.1 what matters first and folds the rest', () => {
    const version = '1.1.1';
    const { open, folds } = pageFor(version, locale);
    expect(open).toEqual(say(version, 'tar_first', 'lm_link', 'memories'));
    expect(folds).toEqual([
      update(
        version,
        'update_inside',
        'update_later',
        'update_later_why',
        'update_by_hand'
      ),
      fold('missing', 'title_missing', say(version, ...readOnlyGaps), []),
      fold('keys', 'title_keys', say(version, 'keys_locked', 'keys_first'), []),
      back(
        '1.1.0',
        '1.1.0',
        ...say(version, 'step_ask', 'step_quit'),
        older('1.1.0'),
        ...say(version, 'step_replace', 'kept')
      ),
      backToFirst,
    ]);
  });

  it('says for 1.1.2 what it still lacks and how to leave it', () => {
    const version = '1.1.2';
    const { open, folds } = pageFor(version, locale);
    expect(open).toEqual(say(version, 'tar_first', 'lm_link', 'subtasks'));
    expect(folds).toEqual([
      update(
        version,
        'update_inside',
        'update_later',
        'update_later_why',
        'update_by_hand'
      ),
      fold(
        'missing',
        'title_missing',
        say(
          version,
          'missing_import',
          'missing_datasets_edit',
          'missing_profile',
          'missing_autopilot',
          'missing_lumen_data'
        ),
        []
      ),
      fold('keys', 'title_keys', say(version, 'keys_locked', 'keys_work'), []),
      fold(
        'export',
        'title_export',
        say(version, 'export_open', 'export_choose'),
        []
      ),
      back(
        '1.1.1',
        '1.1.1',
        ...say(version, 'step_ask', 'step_copy', 'step_pick', 'step_quit'),
        older('1.1.1'),
        ...say(version, 'step_replace', 'step_older_copy', 'back_kept')
      ),
      backToFirst,
    ]);
  });

  it('leads from 1.1.0 back to 1.0.0 alone', () => {
    const version = '1.1.0';
    const { open, folds } = pageFor(version, locale);
    expect(open).toEqual(say(version, 'tar_first', 'lm_link', 'memories'));
    expect(folds[0]).toEqual(update(version, 'update_by_hand'));
    expect(folds.at(-1)).toEqual(backToFirst);
  });

  it('repeats nothing that was checked for 1.1.2 alone', () => {
    const version = '1.1.3';
    const { open, folds } = pageFor(version, locale);
    expect(open).toEqual(say(version, 'lm_link'));
    expect(folds).toEqual([update(version, 'update_by_hand')]);
  });

  it('names what the older app becomes', () => {
    const { native_replaces, native_replaces_both, replaces } =
      copy.new_desktop;
    for (const [version, expected] of [
      ['1.1.0', replaces],
      ['1.1.1', native_replaces],
      ['1.1.2', native_replaces_both],
    ] as const) {
      const text = pageFor(version, locale).main.querySelector(
        '#lumen'
      )!.textContent!;
      for (const sentence of [replaces, native_replaces, native_replaces_both])
        expect(text.includes(sentence), version).toBe(sentence === expected);
    }
  });

  it('uses the names the desktop app gives its buttons and menus', () => {
    const names = {
      en: {
        update_later: ['Later', 'Restart to update'],
        step_ask: ['Settings', 'Install updates', 'Ask first'],
        step_copy: ['File → Go back to a copy'],
        step_copy_first: ['File → Go back to a copy → Newest copy for 1.0'],
        export_open: ['Settings → Data'],
        export_choose: ['Export with files'],
        lm_link: ['Stays on this Mac', 'LM Link'],
      },
      vi: {
        update_later: ['Để sau', 'Khởi động lại để cập nhật'],
        step_ask: ['Cài đặt', 'Cài đặt bản cập nhật', 'Hỏi trước'],
        step_copy: ['Tệp → Quay về bản sao trước'],
        step_copy_first: [
          'Tệp → Quay về bản sao trước → Bản mới nhất mở được bằng 1.0',
        ],
        export_open: ['Cài đặt → Dữ liệu'],
        export_choose: ['Xuất kèm tệp'],
        lm_link: ['Chỉ trên máy Mac này', 'LM Link'],
      },
    }[locale];
    for (const [key, expected] of Object.entries(names))
      expect(
        Array.from(
          before[key as Key].matchAll(/\*\*(.+?)\*\*/g),
          ([, name]) => name
        )
      ).toEqual(expected);
    const { note } = pageFor('1.1.2', locale);
    expect(note.textContent).not.toMatch(/\*\*|\{/);
    expect(textsIn(note, 'strong')).toEqual(
      expect.arrayContaining(Object.values(names).flat())
    );
  });

  it('folds everything else, each entry with its own address', () => {
    for (const version of [...withoutSubtasks, '1.1.2', '1.1.3']) {
      const { main, note, folds } = pageFor(version, locale);
      expect(note.closest('details')).toBeNull();
      expect(note.querySelector('details[open]')).toBeNull();
      // Nothing that only a script could open.
      for (const el of note.querySelectorAll('details'))
        expect(el.firstElementChild!.tagName).toBe('SUMMARY');
      for (const { id } of folds)
        expect(main.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      // The way to the download stays open.
      expect(linksIn(note.querySelector(':scope>.dl-links')!)).toEqual([
        newest(version),
      ]);
    }
  });

  // What a version needs here is short. Longer guides belong in the docs.
  it('stays short for every system and version', () => {
    const named = NEW_DESKTOP.macosIntel;
    const intel = named && 'named' in named ? named.named : [];
    const onPc = [
      ...intel.filter((limit) => limit !== 'lumen_link'),
      'lumen_link_computer',
      'password_store_required',
    ] as const;
    const pages = [
      ...[...withoutSubtasks, '1.0.0', '1.1.2', '1.1.3', '1.2.0'].map(
        (version) => pageFor(version, locale)
      ),
      pageFor('9.8.7', locale, 'macosIntel', intel),
      pageFor('9.8.7', locale, 'windows', ['unsigned']),
      pageFor('9.8.7', locale, 'windows', ['unsigned', ...onPc]),
      pageFor('9.8.7', locale, 'linux', onPc),
    ];
    // The other pages name every limit there is, which no version has.
    const isPublic = ({ id }: Element) => id === 'before-macos';
    expect(OPEN_POINTS).toBe(3);
    for (const { note, open, folds } of pages) {
      expect(open.length).toBeGreaterThan(0);
      expect(open.length).toBeLessThanOrEqual(OPEN_POINTS);
      expect(folds.length).toBeLessThanOrEqual(6);
      // Lists only: no paragraph stands between them.
      expect(note.querySelector('p')).toBeNull();
      for (const list of note.querySelectorAll('ul,ol'))
        expect(list.children.length).toBeLessThanOrEqual(
          isPublic(note) ? 9 : 12
        );
      for (const text of textsIn(note, 'li')) {
        expect(text.length, text).toBeLessThanOrEqual(190);
        expect(text.match(/[.!?](?= |$)/g)?.length ?? 0, text).toBeLessThan(3);
      }
      for (const { texts } of folds) {
        const said = [...open, ...texts];
        expect(said.filter((text, at) => said.indexOf(text) !== at)).toEqual(
          []
        );
      }
    }
    expect(NEW_DESKTOP_SYSTEMS).toHaveLength(4);
  });
});
