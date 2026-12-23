import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LinkedList, LinkedText } from '../src/ui/components/linked-list';
import { I18nProvider } from '../src/ui/i18n';
import { addPiece, cutNames, dropPiece, initialsOf, joinPieces, lineForText, lineForTitle, nameOf, noted, readNames, typeNames, unlink } from '../src/ui/lib/linked-names';
import { titlesQuery } from '../src/ui/queries';
import { pretendBrowser } from './benchmark-sample';

/** Everything a person or a model could have saved, odd or not. */
const TEXTS = [
  '', ' ', '\n', '\n\n\n', '[[Ana Reyes]]', '[[Ana Reyes]], editor', '  - [[Ana Reyes]] (editor)  \n', '[[Ana Reyes]]\n[[Trần Bảo]], kiln repair\n',
  '\n[[Ana Reyes]]\n\n\n[[Trần Bảo]]\n\n', '[[Ana Reyes]], [[Trần Bảo]]; [[Cy Marsh]]\nMinh, my teacher', '[[Ana Reyes]] and [[Trần Bảo]] run the shop',
  'Ask [[Ana Reyes|Ana]] first, then [[Trần Bảo]].', '[[Ana [Reyes]]]', '[[Ana]Reyes]]', '[[[Ana Reyes]]]', '[[Ana Reyes', 'Ana Reyes]]', '[[]]', '[[ ]]', '[[ Ana Reyes ]] ', '[[Ana|]]', '[[|Ana]]',
  '[[Ana\nReyes]]', '[[Ana Reyes]][[Trần Bảo]]', '[[Ana Reyes]],\r\n[[Trần Bảo]] – lamps\r\n\r\nPlain words\r\n', 'one\rtwo\r[[Ana Reyes]]\rthree', '1. [[Ana Reyes]]\n2) [[Trần Bảo]]\n* Minh',
  '[[Ana Reyes]], editor, [[Trần Bảo]], printer', "[[Ana Reyes]]'s team", '[[Ana Reyes]]: [part time] {a} `b`', '👩🏽‍🎨 [[Ana 🌸 Reyes]], 🌸', `[[${'a'.repeat(200)}]]\n[[${'a'.repeat(201)}]]`, '\t[[Ana Reyes]]\t,\teditor\t',
];

describe('text, chips and the same text again', () => {
  test.each(TEXTS)('%j comes back letter for letter', (text) => {
    expect(joinPieces(cutNames(text))).toBe(text);
    // Typing one letter anywhere and taking it back changes nothing, unless it was typed into a name.
    const { text: read, marks } = readNames(text);
    for (let at = 0; at <= read.length; at++) {
      if (marks.some((mark) => at > mark.at && at < mark.end)) continue;
      const more = typeNames(text, `${read.slice(0, at)}§${read.slice(at)}`, at + 1);
      expect(more.text.replace('§', '')).toBe(text);
      expect(typeNames(more.text, read, at).text).toBe(text);
    }
  });

  test('and so do two thousand made from odd parts', () => {
    const parts = ['[[', ']]', '[', ']', '|', 'Ana', 'Trần Bảo', ', ', ' ', '\n', '\r\n', '\r', '- ', '[[Ana]]', '[[Bo|B]]', 'editor', '(', '1. '];
    let seed = 7;
    const next = (max: number) => { seed = (seed * 48_271) % 2_147_483_647; return seed % max; };
    for (let run = 0; run < 2_000; run++) {
      const text = Array.from({ length: next(14) }, () => parts[next(parts.length)]).join('');
      expect(joinPieces(cutNames(text))).toBe(text);
    }
  });
});

describe('a list', () => {
  const names = (text: string) => cutNames(text).map(({ kind, raw }) => { const name = kind === 'name' ? nameOf(raw) : null; return name ? [name.shown, name.note] : raw; });

  test('has a chip for each name with what is said about it, and keeps sentences as text', () => {
    expect(names('[[Ana Reyes]], editor\n- [[Trần Bảo]] (kilns)\n[[Cy|Cy M.]] – prints')).toEqual([['Ana Reyes', 'editor'], ['Trần Bảo', '(kilns)'], ['Cy M.', 'prints']]);
    expect(names('[[Ana]], [[Bo]]; [[Cy]], printer')).toEqual([['Ana', ''], ['Bo', ''], ['Cy', 'printer']]);
    expect(names('[[Ana]] leads design\nMinh, my teacher\n[[Bo]]')).toEqual(['[[Ana]] leads design\nMinh, my teacher', ['Bo', '']]);
    expect(names('[[Ana]], editor, [[Bo]]')).toEqual(['[[Ana]], editor, [[Bo]]']);
  });

  test('loses only what is removed', () => {
    const without = (text: string, index: number) => joinPieces(dropPiece(cutNames(text), index));
    expect([0, 1, 2].map((at) => without('[[A]], x\n[[B]]\n[[C]]', at))).toEqual(['[[B]]\n[[C]]', '[[A]], x\n[[C]]', '[[A]], x\n[[B]]']);
    expect([0, 1, 2].map((at) => without('[[A]], [[B]]\nmore', at))).toEqual(['[[B]]\nmore', '[[A]]\nmore', '[[A]], [[B]]']);
    expect([0, 1].map((at) => without('[[A]][[B]]\nmore', at))).toEqual(['[[B]]\nmore', '[[A]]\nmore']);
    expect(without('[[A]], [[B]]', 1)).toBe('[[A]]');
    expect(without('[[A]]', 0)).toBe('');
  });

  test('gets a new name on a line of its own, with the line breaks it has', () => {
    const plus = (text: string) => joinPieces(addPiece(cutNames(text), { kind: 'name', raw: '[[New]]', end: '' }));
    expect(['', '[[A]]', 'words\n', '[[A]]\r\nwords', '[[A]]\n', ' '].map(plus)).toEqual(['[[New]]', '[[A]]\n[[New]]', 'words\n[[New]]', '[[A]]\r\nwords\r\n[[New]]', '[[A]]\n[[New]]', ' \n[[New]]']);
    expect([lineForText('Minh, my teacher'), lineForText(' Minh '), lineForText('Minh, [[x]]'), lineForText(' ,x'), lineForTitle('Acme, Inc'), lineForTitle('Ana [PM] | x'), lineForTitle('[]')])
      .toEqual(['[[Minh]], my teacher', '[[Minh]]', '[[Minh]], x', '', '[[Acme, Inc]]', '[[Ana PM x]]', '']);
  });

  test('changes what is said about a name and nothing else', () => {
    const say = (text: string, note: string) => joinPieces([noted(cutNames(text)[0]!, note), ...cutNames(text).slice(1)]);
    expect([say('- [[A]] – x\n[[B]]', 'y'), say('[[A]]\n[[B]]', 'y'), say('[[A]],', 'y'), say('[[A]], x\n', ''), say('[[A]] (x)', 'y'), say('[[A|a]], x', 'y [[z]]')])
      .toEqual(['- [[A]] – y\n[[B]]', '[[A]], y\n[[B]]', '[[A]], y', '[[A]]\n', '[[A]], y', '[[A|a]], y z']);
    // Beside another name on the same line it moves to its own line, or that name would read as part of it.
    expect(say('[[A]], [[B]]', 'y')).toBe('[[A]], y\n[[B]]');
  });
});

describe('a text that shows only names', () => {
  const text = 'Ask [[Ana Reyes|Ana]], then [[Bo]] or Bo.';

  test('reads without brackets and says where each name is', () => {
    const { text: read, marks } = readNames(text);
    expect(read).toBe('Ask Ana, then Bo or Bo.');
    expect(marks.map(({ at, end, title }) => [read.slice(at, end), title])).toEqual([['Ana', 'Ana Reyes'], ['Bo', 'Bo']]);
  });

  test('keeps links beside what is typed, and a name that is typed into becomes a word', () => {
    expect(typeNames(text, 'Ask Ana, and then Bo or Bo.', 13).text).toBe('Ask [[Ana Reyes|Ana]], and then [[Bo]] or Bo.');
    expect(typeNames(text, 'Ask Anna, then Bo or Bo.', 7).text).toBe('Ask Anna, then [[Bo]] or Bo.');
    expect(typeNames(text, '', 0).text).toBe('');
    // Of two equal words, the one that was deleted is gone.
    expect(typeNames('[[Bo]] [[Bo|Bo]]', 'Bo', 0).text).toBe('[[Bo|Bo]]');
    expect(typeNames('[[Bo]] [[Bo|Bo]]', 'Bo', 2).text).toBe('[[Bo]]');
  });

  test('turns a link that was just typed into its name, with the caret after it', () => {
    expect(typeNames('With  today', 'With [[Ana]] today', 12)).toEqual({ text: 'With [[Ana]] today', caret: 8 });
    expect(typeNames('[[Bo]] and ', 'Bo and [[Ana]]', 14)).toEqual({ text: '[[Bo]] and [[Ana]]', caret: 10 });
  });

  test('can lose a link and keep its word', () => expect(unlink(text, 0)).toBe('Ask Ana, then [[Bo]] or Bo.'));
  test('has letters for a round picture', () => expect(['Ana Reyes', 'Trần Bảo Đức', 'bo', '(x) 7', ''].map(initialsOf)).toEqual(['AR', 'TĐ', 'B', 'X7', '']));
});

describe('on the page', () => {
  let restore = () => {};
  beforeAll(() => { restore = pretendBrowser('en'); });
  afterAll(() => restore());
  const render = async (part: ReactNode, titles: Record<string, { id: string; title: string }[]> = {}) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } } });
    for (const [title, found] of Object.entries(titles)) client.setQueryData(titlesQuery(title, undefined, 8).queryKey, found.map((item) => ({ ...item, collectionId: 'default-contacts' })));
    const router = createRouter({ routeTree: createRootRoute({ component: () => part }), history: createMemoryHistory(), origin: 'http://localhost' });
    await router.load();
    return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider></I18nProvider>);
  };
  const saved: string[] = [];
  const shared = { id: 'x', label: 'Key people', placeholder: 'Who', onChange: (text: string) => { saved.push(text); } };

  test('no link shows its brackets, and opening saves nothing', async () => {
    for (const value of TEXTS.filter((text) => readNames(text).marks.length && !readNames(text).text.includes('[['))) for (const part of [<LinkedList key="list" {...shared} value={value} what="people" />, <LinkedText key="text" {...shared} value={value} />, <LinkedText key="short" {...shared} short value={value} />]) {
      expect(await render(part)).not.toContain('[[');
    }
    expect(saved).toEqual([]);
  });

  test('a name opens its record only when it leads to exactly one', async () => {
    const page = await render(<LinkedList {...shared} value={'[[Ana Reyes]], editor\n[[Bo]]\n[[Cy]]'} what="people" />, {
      'Ana Reyes': [{ id: 'r1', title: 'ana reyes' }, { id: 'r2', title: 'Ana Reyes-Holt' }], Bo: [{ id: 'r3', title: 'Bo' }, { id: 'r4', title: 'Bo' }], Cy: [],
    });
    expect([...page.matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, to]) => to)).toEqual(['/c/default-contacts?record=r1']);
    for (const said of ['Ana Reyes', 'editor', 'Bo', 'Cy', 'Remove Cy']) expect(page).toContain(said);
  });
});
