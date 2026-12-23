import { expect, test } from 'bun:test';
import { markdownCitations } from '../src/ui/components/markdown-citations';
import { markdownNames, namedSource } from '../src/ui/components/markdown-names';
import { nameParts } from '../src/ui/lib/short-name';

type Node = { type: string; value?: string; url?: string; children?: Node[] };
const text = (value: string): Node => ({ type: 'text', value });
const run = (names: string[], ...children: Node[]) => {
  const root: Node = { type: 'root', children: [{ type: 'paragraph', children }] };
  markdownNames({ names })(root);
  return root.children![0]!.children!.map((node) => node.type === 'link' ? `<${namedSource(node.url)}:${node.children![0]!.value}>` : node.children ? node.children.map((child) => child.type) : node.value);
};

test('names of cited records are links, whole words only and the longest first', () => {
  expect(run(['Rạch Lụa', 'Rạch Lụa replaces Hòn Giấy'], text('Rạch Lụa replaces Hòn Giấy, so Rạch Lụa stays.'))).toEqual(['<2:Rạch Lụa replaces Hòn Giấy>', ', so ', '<1:Rạch Lụa>', ' stays.']);
  expect(run(['Kim'], text('Kimberley met Kim.'))).toEqual(['Kimberley met ', '<1:Kim>', '.']);
  expect(run(['C++ (notes)'], text('See C++ (notes).'))).toEqual(['See ', '<1:C++ (notes)>', '.']);
  // Written with separate marks, as some keyboards and models do.
  expect(run(['Rạch Lụa'], text('Rạch Lụa'.normalize('NFD')))).toEqual(['<1:Rạch Lụa>']);
});

test('a name in code marks is a link, other code and links stay', () => {
  expect(run(['Harbour plan'], { type: 'inlineCode', value: 'Harbour plan' }, { type: 'inlineCode', value: 'Harbour plan.md' })).toEqual(['<1:Harbour plan>', 'Harbour plan.md']);
  const link = { type: 'link', url: 'https://example.org', children: [text('Harbour plan')] };
  const root = { type: 'root', children: [link] };
  markdownNames({ names: ['Harbour plan'] })(root);
  expect(root.children[0]!.children).toEqual([text('Harbour plan')]);
});

test('what is too short or only a number is no name, and untitled records are skipped', () => {
  expect(run(['', 'Al', '2026', ' '], text('Al wrote it in 2026.'))).toEqual(['Al wrote it in 2026.']);
});

test('a name two cited records share is a link only with a number right behind it', () => {
  const shown = (names: string[], ...children: Node[]) => {
    const root: Node = { type: 'root', children };
    markdownCitations()(root);
    markdownNames({ names })(root);
    const read = (node: Node): string => node.type === 'link' && namedSource(node.url) ? `<${namedSource(node.url)}:${node.children!.map(read).join('')}>` : node.value ?? (node.children ?? []).map(read).join('');
    return children.map(read);
  };
  const line = (...children: Node[]): Node => ({ type: 'paragraph', children });
  const names = ['Kim', 'Kim', 'Olu'];
  const of = (value: string) => shown(names, line(text(value)))[0];
  expect(of('Kim [1] is from Hue. Kim [2] is from Berlin.')).toBe('<1:Kim> [1] is from Hue. <2:Kim> [2] is from Berlin.');
  expect(of('"Kim," [2] and Kim\n[1][3].')).toBe('"<2:Kim>," [2] and <1:Kim>\n[1][3].');
  // No number, the number of somebody else, both numbers, a number after other words, and one before the name.
  expect(of('Kim met Olu [3].')).toBe('Kim met <3:Olu> [3].');
  expect(of('Kim [3] and Kim [1][2].')).toBe('Kim [3] and Kim [1][2].');
  expect(of('Kim, who moved [2]. See [1] Kim.')).toBe('Kim, who moved [2]. See [1] Kim.');
  expect(of('Kim, Kim [2]')).toBe('Kim, <2:Kim> [2]');
  // In bold or code marks the number stands outside. Another paragraph is not near.
  expect(shown(names, line({ type: 'strong', children: [text('Kim')] }, text(' [2]')), line({ type: 'inlineCode', value: 'Kim' }, text(' [1] '), { type: 'inlineCode', value: 'Kim' }))).toEqual(['<2:Kim> [2]', '<1:Kim> [1] Kim']);
  expect(shown(names, line(text('Kim')), line(text('[2]')))).toEqual(['Kim', '[2]']);
});

test('a long name is cut between letters, never inside one', () => {
  const family = '\u{1F469}\u200D\u{1F469}\u200D\u{1F467}', marked = 'e\u0302\u0301';
  expect(nameParts('Sensors take a reading every 30 minutes')).toEqual(['Sensors take a reading every ', '30 minutes']);
  expect(nameParts('Harbour plan')).toEqual(['Harbour plan']);
  expect(nameParts('x'.repeat(26))).toHaveLength(1);
  expect(nameParts(family.repeat(9))).toEqual([family.repeat(9)]);
  for (const letter of [family, marked, '\u{1F600}']) {
    expect(nameParts(`${'x'.repeat(20)}${letter}${'y'.repeat(9)}`)).toEqual(['x'.repeat(20), letter + 'y'.repeat(9)]);
    expect(nameParts(`${'x'.repeat(20)}${letter}${'y'.repeat(10)}`)).toEqual(['x'.repeat(20) + letter, 'y'.repeat(10)]);
  }
});
