import { afterAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from '@tanstack/react-router';
import { parseHTML } from 'linkedom';
import { renderToStaticMarkup } from 'react-dom/server';
import { readCmsContent } from '../../src/main/this-mac/apps/cms';
import { en, vi } from '../src/ui/app/texts/cms';
import { I18nProvider } from '../src/ui/i18n';
import { en as appEn } from '../src/ui/i18n/en';
import {
  entriesQuery,
  sectionQuery,
  sectionsQuery,
} from '../src/ui/routes/cms/calls';
import {
  type EntryContent,
  emptyEntry,
  isBlank,
  isDayAndTime,
  isHalfTyped,
  type Kept,
  numberFrom,
  numberTyping,
  readiness,
  retitled,
  type Row,
  type SectionContent,
  slugFrom,
  slugTyped,
  tidy,
  valueOf,
  withValue,
  wordsOf,
} from '../src/ui/routes/cms/model';
import { readDay, readTime, writeDay } from '../src/ui/lib/date-input';
import { PreviewText } from '../src/ui/routes/cms/preview-text';
import { sectionFrom, TEMPLATES } from '../src/ui/routes/cms/templates';

// The page finds its place in the address, and that file reads the address of its document when it is loaded.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { hash: '' },
});
const { CmsView } = await import('../src/ui/routes/cms');
Reflect.deleteProperty(globalThis, 'location');

/** Drawn once, the page only asks it where it is. */
const router = createRouter({
  routeTree: createRootRoute(),
  history: createMemoryHistory({ initialEntries: ['/cms'] }),
  isServer: true,
  origin: 'http://localhost',
});

// The provider reads the chosen language and writes it on the document.
const pretend = {
  document: { documentElement: { lang: '' } },
  localStorage: { getItem: () => 'en', setItem() {} },
};
const before = Object.keys(pretend).map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const
);
for (const [name, value] of Object.entries(pretend))
  Object.defineProperty(globalThis, name, { configurable: true, value });
// All test files share one process, and an editor looks for a real document.
afterAll(() => {
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
const shown = (text: string) =>
  renderToStaticMarkup(
    <I18nProvider>
      <PreviewText text={text} />
    </I18nProvider>
  );
const t = (key: string) => (en as Record<string, string>)[key]!;
const same = (text: string) => text;

describe('the preview treats content as data', () => {
  test('Markdown is shown, so the checks below look at a preview that works', () => {
    const html = shown('# Moon tea\n\nA **strong** cup.\n\n- one\n- two');
    expect(html).toContain('Moon tea');
    expect(html).toMatch(/<h1[ >]/);
    expect(html).toMatch(/<li[ >]/);
    expect(html).toMatch(/strong<\/(?:span|strong)>/);
  });
  for (const [name, text] of Object.entries({
    script: 'a\n\n<script>window.bad=1</script>\n\nb',
    'script in a line': 'a <script src="https://example.com/x.js"></script> b',
    handler: '<img src=x onerror="window.bad=1"> b',
    svg: '<svg onload="window.bad=1"><script>1</script></svg>\n\nb',
    frame:
      '<iframe src="https://example.com" srcdoc="<script>1</script>"></iframe>\n\nb',
    form: '<form action="https://example.com"><input name="a"><button>Go</button></form>\n\nb',
    style:
      '<style>body{display:none}</style><link rel="stylesheet" href="https://example.com/a.css">\n\nb',
    link: '[b](https://example.com/page) <a href="https://example.com">x</a>',
    'script link':
      '[b](javascript:window.bad=1) [c](data:text/html,<script>1</script>)',
    'automatic link': 'https://example.com b',
    picture:
      '![b](https://example.com/spy.png) ![c](data:image/svg+xml;base64,AAAA)',
    diagram: '```mermaid\ngraph TD; b-->c; click b "javascript:alert(1)"\n```',
    footnote: 'b[^1]\n\n[^1]: note',
  }))
    test(name, () => {
      const html = shown(text);
      expect(html).toContain('b');
      expect(html).not.toMatch(
        /<(?:script|iframe|img|svg|style|link|form|object|embed|a|button)[\s>]/i
      );
      expect(html).not.toMatch(
        /<[^>]*\s(?:on\w+|href|src|srcdoc|action|formaction)=/i
      );
      expect(html).not.toMatch(/<[^>]*(?:javascript|data):/i);
    });
  test('HTML is left out, also tags that do no harm', () => {
    const html = shown(
      'a <mark>word</mark> here\n\n<details><summary>folded</summary></details>\n\n<h2>big</h2>\n\n> <h3>quoted</h3>'
    );
    expect(html).toContain('word');
    expect(html).not.toMatch(/<(?:mark|details|summary|h2|h3)[\s>]/i);
    expect(html).not.toMatch(/folded|big|quoted/);
  });
  test('the address of a link can be read', () =>
    expect(shown('[b](https://example.com/page)')).toContain(
      'title="https://example.com/page"'
    ));
});

describe('only a list that was read can say that there is no section', () => {
  /** The page as it is drawn first. `known` is what an earlier read has found. */
  async function drawn({ known, fails }: { known?: []; fails: boolean }) {
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          networkMode: 'always',
          refetchOnMount: false,
          retry: false,
          retryOnMount: false,
        },
      },
    });
    client.setQueryData(entriesQuery.queryKey, []);
    if (known) client.setQueryData(sectionsQuery.queryKey, known);
    if (fails)
      await client
        .fetchQuery({
          ...sectionsQuery,
          queryFn: () => Promise.reject(new Error('not read')),
        })
        .catch(() => {});
    return renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <RouterContextProvider router={router as never}>
            <CmsView />
          </RouterContextProvider>
        </QueryClientProvider>
      </I18nProvider>
    );
  }
  test('read and empty: it says so', async () => {
    const html = await drawn({ known: [], fails: false });
    expect(html).toContain(en['cms.first']);
    expect(html).toContain(en['cms.noSections']);
    expect(html).not.toContain(en['cms.notRead']);
  });
  for (const [name, known] of [
    ['never read', undefined],
    ['read once, and not the next time', [] as []],
  ] as const)
    test(name, async () => {
      const html = await drawn({ known, fails: true });
      expect(html).toContain(en['cms.notRead']);
      expect(html).not.toContain(en['cms.first']);
      expect(html).not.toContain(en['cms.noSections']);
    });
  test('still reading: it says neither', async () => {
    const html = await drawn({ fails: false });
    expect(html).not.toContain(en['cms.first']);
    expect(html).not.toContain(en['cms.noSections']);
    expect(html).not.toContain(en['cms.notRead']);
  });
});

describe('only a section whose entries were read can say that it is empty', () => {
  const section: Row = {
    id: 'sec-tea',
    title: 'Tea notes',
    line: 'tea-notes',
    parent: null,
    changed_at: 1,
  };
  const openSection: Kept<SectionContent> = {
    id: section.id,
    title: section.title,
    parent: null,
    changed_at: 1,
    content: {
      format: 1,
      slug: 'tea-notes',
      type: 'custom',
      description: '',
      body: true,
      fields: [],
    },
  };
  const entry: Row = {
    id: 'entry-oolong',
    title: 'Oolong harvest',
    line: 'oolong-harvest',
    parent: section.id,
    changed_at: 2,
  };
  /** The section as it is drawn first. `known` is what an earlier read has found. */
  async function drawn({ known, fails }: { known?: Row[]; fails: boolean }) {
    const client = new QueryClient({
      defaultOptions: {
        queries: {
          networkMode: 'always',
          refetchOnMount: false,
          retry: false,
          retryOnMount: false,
        },
      },
    });
    client.setQueryData(sectionsQuery.queryKey, [section]);
    client.setQueryData(sectionQuery(section.id).queryKey, openSection);
    if (known) client.setQueryData(entriesQuery.queryKey, known);
    if (fails)
      await client
        .fetchQuery({
          ...entriesQuery,
          queryFn: () => Promise.reject(new Error('not read')),
        })
        .catch(() => {});
    return renderToStaticMarkup(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <RouterContextProvider router={router as never}>
            <CmsView chosen={section.id} />
          </RouterContextProvider>
        </QueryClientProvider>
      </I18nProvider>
    );
  }
  const hasRetry = (html: string) => {
    const { document } = parseHTML(
      `<!doctype html><html><head></head><body>${html}</body></html>`
    );
    return [...document.querySelectorAll('button')].some(
      (one) => one.textContent?.trim() === appEn['app.retry']
    );
  };
  test('read and empty: it says so', async () => {
    const html = await drawn({ known: [], fails: false });
    expect(html).toContain(en['cms.none']);
    expect(html).not.toContain(en['cms.notRead']);
    expect(hasRetry(html)).toBe(false);
  });
  test('read once as empty, and the next read fails: only the error and retry', async () => {
    const html = await drawn({ known: [], fails: true });
    expect(html).toContain(en['cms.notRead']);
    expect(hasRetry(html)).toBe(true);
    expect(html).not.toContain(en['cms.none']);
    expect(html).not.toContain(en['cms.noMatch']);
  });
  test('entries from an earlier read stay visible when the next read fails', async () => {
    const html = await drawn({ known: [entry], fails: true });
    expect(html).toContain(entry.title);
    expect(html).toContain(en['cms.notRead']);
    expect(hasRetry(html)).toBe(true);
    expect(html).not.toContain(en['cms.none']);
  });
});

test('addresses are made from titles, Vietnamese ones too', () => {
  expect(slugFrom('Trà Đá & Phở!')).toBe('tra-da-pho');
  expect(slugFrom('  ---  ')).toBe('');
  expect(slugFrom(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79));
  expect(slugTyped('My ')).toBe('my-');
  const draft = retitled(emptyEntry(), 'Moon tea');
  expect(draft.content.slug).toBe('moon-tea');
  expect(retitled(draft, 'Sun tea').content.slug).toBe('sun-tea');
  const own = { ...draft, content: { ...draft.content, slug: 'mine' } };
  expect(retitled(own, 'Sun tea').content.slug).toBe('mine');
  expect(
    tidy({ ...draft, content: { ...draft.content, slug: 'my-' } }).content.slug
  ).toBe('my');
});

test('what the page writes is what the app accepts, for every template', () => {
  for (const template of [undefined, ...TEMPLATES]) {
    const section = sectionFrom(template, 'Invented', slugFrom('Invented'), t);
    expect(
      JSON.parse(
        readCmsContent('cms-collection', section.content, 1e6, same).content
      )
    ).toEqual(section.content);
    let content: EntryContent = retitled(emptyEntry(), 'Moon tea').content;
    for (const field of section.content.fields)
      content = withValue(
        content,
        field,
        field.type === 'number'
          ? 1.5
          : field.type === 'boolean'
            ? true
            : field.type === 'string-array'
              ? ['a']
              : 'a'
      );
    expect(
      JSON.parse(readCmsContent('cms-entry', content, 1e6, same).content)
    ).toEqual(content);
    for (const field of section.content.fields)
      expect(valueOf(content, field)).toBeDefined();
  }
});

test('an empty value is no value, and nothing comes from JavaScript itself', () => {
  const field = { scope: 'metadata', key: 'a' } as const;
  const { content } = emptyEntry();
  expect(withValue(withValue(content, field, 'x'), field, '')).toEqual(content);
  expect(withValue(content, field, false).metadata).toEqual({ a: false });
  expect(
    valueOf(content, { scope: 'metadata', key: 'toString' })
  ).toBeUndefined();
  expect(wordsOf(['a', 'b'])).toBe('a, b');
  expect(isBlank(emptyEntry())).toBe(true);
});

test('readiness names what is missing', () => {
  const { fields } = sectionFrom(
    TEMPLATES.find(({ id }) => id === 'profile'),
    'Profile',
    'profile',
    t
  ).content;
  const missing = (draft: Parameters<typeof readiness>[0]) =>
    readiness(draft, fields)
      .filter(({ done }) => !done)
      .map(({ id }) => id);
  expect(missing(emptyEntry())).toEqual(['title', 'slug', 'content', 'fields']);
  const draft = retitled(emptyEntry(), 'Nobody');
  expect(
    missing({
      ...draft,
      content: withValue(
        draft.content,
        { scope: 'profile_data', key: 'displayName' },
        'Nobody'
      ),
    })
  ).toEqual([]);
});

test('both languages say everything', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const words of [...Object.values(en), ...Object.values(vi)])
    expect(words.trim()).not.toBe('');
});

test('a number that can be read in two ways is refused, not guessed', () => {
  for (const typed of [
    '150.000',
    '1,234',
    '1.234,5',
    '1,234.5',
    '1.234.567',
    '-12.500',
    '150 000',
    '0x10',
    '1e5',
    'Infinity',
    'abc',
    '.',
    '1234567890123456',
  ])
    expect([typed, numberFrom(typed)]).toEqual([typed, null]);
  const clear: Record<string, number> = {
    '150000': 150_000,
    ' 12 ': 12,
    '1.5': 1.5,
    '1,5': 1.5,
    '1.': 1,
    '0.125': 0.125,
    '0,125': 0.125,
    '1234.567': 1234.567,
    '-3,25': -3.25,
    '1.2340': 1.234,
  };
  for (const [typed, number] of Object.entries(clear))
    expect([typed, numberFrom(typed)]).toEqual([typed, number]);
});

test('a number that is refused at its last key puts back the value from before, not its first digits', () => {
  for (const before of [200_000, undefined]) {
    const typing = numberTyping(before);
    const keys = (text: string) =>
      [...text].map((_, index) => typing.type(text.slice(0, index + 1)));
    const typed = keys('150.000');
    // Clear up to here, so each of these may have been saved during a pause.
    expect(typed.slice(0, 6).map(({ value }) => value)).toEqual([
      1, 15, 150, 150, 150, 150,
    ]);
    expect(typed.at(-1)).toEqual({ value: before, wrong: true });
    // Left as it is and typed on later: still the value from before.
    typing.leave();
    expect(typing.type('150.000x')).toEqual({ value: before, wrong: true });
    expect(typing.type('150000')).toEqual({ value: 150_000, wrong: false });
    // A clear number that was left is the value from before for the next typing.
    typing.leave();
    expect(keys('1.234').at(-1)).toEqual({ value: 150_000, wrong: true });
    expect(typing.type('')).toEqual({ value: undefined, wrong: false });
  }
});

test('a date typed in part is held, and neither the kept one nor an empty field is', () => {
  const day = (text: string, kept = '2026-12-22') =>
    isHalfTyped(text, writeDay(kept), readDay);
  for (const text of [
    '/12/2026',
    '22/12',
    '22/12/20',
    '22/12/202',
    '2',
    '31/2/2026',
    'soon',
  ])
    expect([text, day(text)]).toEqual([text, true]);
  for (const text of ['22/12/2026', '1/1/2027', '2027-01-01', ''])
    expect([text, day(text)]).toEqual([text, false]);
  // What came from elsewhere and is no date can stay as it is.
  expect(day('soon', 'soon')).toBe(false);
  expect(isHalfTyped('9:3', '09:30', readTime)).toBe(true);
  expect(isHalfTyped('09:45', '09:30', readTime)).toBe(false);
});

test('a moment that the two fields cannot show whole is shown as text', () => {
  for (const text of ['', '2026-12-22T09:30'])
    expect([text, isDayAndTime(text)]).toEqual([text, true]);
  for (const text of [
    '2026-12-22T09:30:00Z',
    '2026-12-22T09:30+07:00',
    '2026-12-22T09:30:15',
    '2026-12-22',
  ])
    expect([text, isDayAndTime(text)]).toEqual([text, false]);
});
