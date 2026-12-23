import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { openApp } from '../src/app';
import { listInLine, listKind, startInLine } from '../src/domain/value-lists';
import type { FindResult } from '../src/find/find';
import { ORGANIZATIONS, PROFILES } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';
import { fitting, valueList } from '../src/ui/lib/value-list';
import { snippet } from '../src/ui/routes/notes/draft';
import { memoryKeychain, temporaryHome } from './helpers';

const NAMES = 'Fernlight\nFernlight Studio\nFernlight University, Norway';

describe('which fields are lists', () => {
  test('built-in ones by their key, and only in their own datasets', () => {
    expect([ORGANIZATIONS, PROFILES].map((id) => listKind(id, 'people', 'Minh'))).toEqual(['people', 'people']);
    expect([listKind(ORGANIZATIONS, 'other_names', NAMES), listKind(ORGANIZATIONS, 'projects', 'x'), listKind(ORGANIZATIONS, 'about', NAMES), listKind('default-notes', 'people', NAMES), listKind(ORGANIZATIONS, 'people', ' \n')]).toEqual(['names', 'projects', null, null, null]);
  });

  test('anywhere else only when every line is a link and nothing more', () => {
    expect(['[[Ana]]', ' [[Ana]] \r\n\r\n[[Bo|Bo the cat]]'].map((text) => listKind('own', 'notes', text))).toEqual(['links', 'links']);
    for (const text of ['', '[[Ana]] leads', '[[Ana]], [[Bo]]', '- [[Ana]]\n- [[Bo]]', '[[Ana]]\nBo', '[[ ]]', 'Ana\nBo']) expect(listKind('own', 'notes', text)).toBeNull();
  });
});

describe('the values', () => {
  test('are never cut at a comma', () => {
    expect(valueList(ORGANIZATIONS, 'other_names', `${NAMES}\n\n- 1. FC Fernlight; FS`)!.values.map(({ name }) => name)).toEqual(['Fernlight', 'Fernlight Studio', 'Fernlight University, Norway', '1. FC Fernlight', 'FS']);
  });

  test('of people keep what is said about them, and a sentence keeps its links', () => {
    expect(valueList(ORGANIZATIONS, 'people', '[[Ana Reyes|Ana]], printer\r\n[[Bo]]\nMinh, who **fixes** the kiln\n[[Cy]] taught [[Bo]]')!.values).toEqual([
      { name: 'Ana', title: 'Ana Reyes', note: 'printer' }, { name: 'Bo', title: 'Bo' }, { name: 'Minh, who fixes the kiln' }, { name: 'Cy taught Bo', text: '[[Cy]] taught [[Bo]]' },
    ]);
  });

  test('show as many on one line as can be read, and always one', () => {
    expect([fitting(['Fernlight', 'Fernlight Studio Ltd', 'FS'], 40), fitting(['Fernlight', 'Fernlight Studio Ltd', 'FS'], 30), fitting(['A name that is longer than the line'], 20), fitting(['A', 'B', 'C'], 40), fitting([], 40)]).toEqual([3, 2, 1, 3, 0]);
  });

  test('stay apart on one line, also when there are many', () => {
    expect(listInLine(ORGANIZATIONS, 'other_names', NAMES)).toBe('Fernlight · Fernlight Studio · Fernlight University, Norway');
    expect(listInLine('own', 'notes', '[[Ana]]\n[[Bo|B]]')).toBe('Ana · B');
    expect(startInLine('own', 'notes', 'A text\non two lines', 90)).toBe('A text on two lines');
    const many = Array.from({ length: 30 }, (_, at) => `[[Person ${at}]]`).join('\n');
    expect([valueList(ORGANIZATIONS, 'people', many)!.values.length, startInLine(ORGANIZATIONS, 'people', many, 30)]).toEqual([30, 'Person 0 · Person 1 · Person…']);
    expect(snippet({ title: 'x', body: '[[Ana]]\n[[Bo]]', tags: '' })).toBe('Ana · Bo');
  });
});

describe('a text as it is read', () => {
  const before = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
  beforeAll(() => { globalThis.document = { documentElement: {} } as Document; Object.defineProperty(navigator, 'language', { value: 'en', configurable: true }); });
  afterAll(() => { globalThis.document = before.document; if (before.language) Object.defineProperty(navigator, 'language', before.language); else Reflect.deleteProperty(navigator, 'language'); });
  const html = (text: string, more = {}) => renderToStaticMarkup(<I18nProvider><MarkdownRenderer text={text} record {...more} /></I18nProvider>);
  const breaks = (text: string, more = {}) => html(text, more).split('<br').length - 1;

  test('a line break someone typed is shown, once', () => {
    expect([breaks('One\nTwo'), breaks('One\r\nTwo\nThree'), breaks('One  \nTwo'), breaks('**One\nTwo** x'), breaks('> One\n> Two'), breaks('- One\n  Two\n- Three')]).toEqual([1, 2, 1, 1, 1, 1]);
  });

  test('lists, tables, headings, code and paragraphs stay as they were', () => {
    for (const text of ['One\n\nTwo', '- One\n- Two\n  - Three', '1. One\n2. Two', '# One\nTwo', '| A | B |\n|---|---|\n| 1 | 2 |', '```\none\ntwo\n```', '`one\ntwo`']) expect(breaks(text)).toBe(0);
  });

  test('a comparison still marks only what changed', () => {
    const shown = html('One\nTwo\nFour', { changes: { other: 'One\nTwo\nThree', side: 'after', whole: true } });
    expect([shown.match(/<ins[^>]*>([^<]*)<\/ins>/)?.[1], shown.split('<br').length - 1]).toEqual(['Four', 2]);
  });

  test('an answer in chat reads as before', () => {
    expect(renderToStaticMarkup(<I18nProvider><MarkdownRenderer text={'One\nTwo'} onCitation={() => {}} /></I18nProvider>)).not.toContain('<br');
  });
});

test('search finds the same records and keeps the values apart, and reading changes nothing', async () => {
  const data = temporaryHome();
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const call = (method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }));
    const { id } = await call('POST', '/api/profile/organizations', { name: 'Kite Trust' }) as { id: string };
    await call('PUT', `/api/profile/organizations/${id}`, { other_names: NAMES });
    const saved = JSON.stringify(app.store.getRecord(id));
    const found = await call('GET', '/api/find?q=norway') as FindResult;
    expect(found.records.map(({ id: at, text }) => [at, text])).toEqual([[id, '…Studio · Fernlight University, Norway']]);
    expect(JSON.stringify(app.store.getRecord(id))).toBe(saved);
  } finally { app.close(); data.cleanup(); }
});
