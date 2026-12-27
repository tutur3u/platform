import { expect, test } from 'bun:test';
import type { JSONContent } from '@tiptap/core';
import { closeHistory, history, undo } from '@tiptap/pm/history';
import { Slice } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { textSchema } from '../src/ui/components/formatted-text/extensions';
import {
  fromMarkdown,
  LONGEST,
  LONGEST_RUN,
  MOST_LAZY,
  MOST_SIGNS,
} from '../src/ui/components/formatted-text/markdown';

const schema = textSchema();
const read = (text: string): JSONContent[] | null =>
  fromMarkdown(text, schema)?.content.toJSON() ?? null;
/** The kinds of the parts, and what is in them, as one short text. */
const short = (nodes: JSONContent[] = []): string =>
  nodes
    .map(({ type, text, marks, content, attrs }) => {
      if (type === 'text')
        return marks
          ? `${marks.map((mark) => mark.type).join('+')}(${text})`
          : text;
      const more = attrs?.level ?? attrs?.checked ?? '';
      return `<${type}${more}>${short(content)}`;
    })
    .join('');
const all = (text: string) => short(read(text) ?? []);
const words = (text: string) =>
  fromMarkdown(text, schema)?.content.textBetween(
    0,
    fromMarkdown(text, schema)!.content.size,
    '\n',
    '\n'
  );

test('headings, lists, tables, links and code get their form', () => {
  expect(all('# Phở\n\n## Nước *dùng*\n\nXương **bò** ~~gà~~')).toBe(
    '<heading1>Phở<heading2>Nước italic(dùng)<paragraph>Xương bold(bò) strike(gà)'
  );
  expect(all('**Mua**\n\n- gừng\n  1. một\n  2. hai\n- quế')).toBe(
    '<paragraph>bold(Mua)<bulletList><listItem><paragraph>gừng<orderedList><listItem><paragraph>một<listItem><paragraph>hai<listItem><paragraph>quế'
  );
  expect(all('- [x] a\n- [ ] b\n- c')).toBe(
    '<taskList><taskItemtrue><paragraph>a<taskItemfalse><paragraph>b<bulletList><listItem><paragraph>c'
  );
  expect(all('| a | b |\n|:-|-:|\n| 1<br>2 | `x` |')).toBe(
    '<table><tableRow><tableHeader><paragraph>a<tableHeader><paragraph>b<tableRow><tableCell><paragraph>1<hardBreak>2<tableCell><paragraph>code(x)'
  );
  expect(all('```js\nlet a = "*b*";\n```')).toBe('<codeBlock>let a = "*b*";');
  expect(all('> eins\n> zwei\n\n---')).toBe(
    '<blockquote><paragraph>eins<hardBreak>zwei<horizontalRule>'
  );
  expect(all('**a *b `c`***')).toBe(
    '<paragraph>bold(a )bold+italic(b )code(c)'
  );
});
test('what is not clearly Markdown stays as it is', () => {
  for (const text of [
    'Xin chào',
    'a\nb\n\nc',
    '- 500\n- 300',
    '1. Mai\n2. Lan',
    '24. December\n26. December',
    '# install\nnpm i\n# start\nnpm start',
    '# list\n- a\n- b',
    'def __init__(self, **a, **b):\n    return a**b**2',
    'snake_case and *one* star',
    'https://example.com/a_b',
    '-----',
    'a | b',
    '<b>bold</b>',
    'if (a) {\n    handlers[name](event);\n    list[0](a_b, c_d);\n}',
    '[docs](docs/other.md)',
    '',
  ])
    expect([text, read(text)]).toEqual([text, null]);
  expect(read(`**a** ${'x'.repeat(200_000)}`)).toBe(null);
});
test('unclosed instructions stay literal between formatted blocks', () => {
  const line = 'a<?'.repeat(600);
  expect(all(`## A\n\n${line}\n\n**b**`)).toBe(
    `<heading2>A<paragraph>${line}<paragraph>bold(b)`
  );
  expect(all('**a** <?open *still formatted*')).toBe(
    '<paragraph>bold(a) <?open italic(still formatted)'
  );
});

test('no HTML and no picture comes in, and their letters stay', () => {
  const text =
    '**a** <img src="https://a.example/x.png" onerror="alert(1)"> ![b](https://a.example/y.png)\n\n<script>alert(1)</script>\n\n<details>\nc\n</details>';
  const got = all(text);
  expect(got.replace(/<(?:paragraph|hardBreak)>/g, '')).toBe(
    'bold(a) <img src="https://a.example/x.png" onerror="alert(1)"> ![b](https://a.example/y.png)<script>alert(1)</script><details>c</details>'
  );
  const kinds = JSON.stringify(read(text)).match(/"type":"\w+"/g);
  expect([...new Set(kinds)].toSorted()).toEqual([
    '"type":"bold"',
    '"type":"hardBreak"',
    '"type":"paragraph"',
    '"type":"text"',
  ]);
});
test('only addresses that Docs may link become links', () => {
  const link = (address: string) =>
    read(`**a** [b](${address})`)?.[0]?.content?.at(-1);
  expect(link('https://a.example/x?y=1')).toMatchObject({
    text: 'b',
    marks: [{ type: 'link', attrs: { href: 'https://a.example/x?y=1' } }],
  });
  for (const address of [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'java&#10;script:alert(1)',
    'data:text/html,x',
    'file:///etc/hosts',
    'tuturuuu:open',
    'docs/other.md',
    '/x',
    '#x',
  ]) {
    const got = JSON.stringify(read(`**a** [b](${address})`));
    expect(got).not.toContain('"link"');
    expect(got).toContain('[b](');
  }
  expect(all('[`c`](https://a.example)')).toBe('<paragraph>link(c)');
});
test('an address that may be linked is a sign by itself', () => {
  expect(all('See [b](https://a.example)')).toBe('<paragraph>See link(b)');
  expect(all('[a][q]\n\n[q]: https://a.example')).toBe('<paragraph>link(a)');
});
test('no word gets lost', () => {
  expect(words('## a &amp; b \\* c')).toBe('a & b * c');
  // An address below the text belongs to its link. One that nobody uses stays.
  expect(
    words('[a][q]\n\n[q]: https://a.example\n[z]: https://z.example')
  ).toBe('a\n[z]: https://z.example');
  expect(words('**a**\n\n3. x\n5. y')).toBe('a\n3. x\n5. y');
  expect(words('**a**\n\n1. x\n1. y')).toBe('a\nx\ny');
});
test('one "Undo" brings back what was there', () => {
  let state = EditorState.create({ schema, plugins: [history()] });
  state = state.apply(state.tr.insertText('Before'));
  state = state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, 1, 7))
  );
  const before = state.doc;
  const slice = fromMarkdown('# A\n\n- b\n- c\n\n**d**', schema)!;
  // As the editor pastes it.
  state = state.apply(closeHistory(state.tr));
  state = state.apply(
    state.tr.replaceSelection(Slice.maxOpen(slice.content, true))
  );
  expect(short(state.doc.toJSON().content)).toBe(
    '<heading1>A<bulletList><listItem><paragraph>b<listItem><paragraph>c<paragraph>bold(d)'
  );
  undo(state, (tr) => {
    state = state.apply(tr);
  });
  expect(state.doc.eq(before)).toBe(true);
});

/** Texts made to keep the page busy, each as long as a text may be that is read at all. */
const HOSTILE: Record<string, (length: number) => string> = {
  'only [': (length) => '['.repeat(length),
  'only *': (length) => '*'.repeat(length),
  'only _': (length) => '_'.repeat(length),
  'only `': (length) => '`'.repeat(length),
  'only ~': (length) => '~'.repeat(length),
  'only <': (length) => '<'.repeat(length),
  'only >': (length) => '>'.repeat(length),
  'quotes in quotes': (length) => '> '.repeat(length / 2),
  'lists in lists': (length) => '- '.repeat(length / 2),
  'numbers in numbers': (length) => '1. '.repeat(length / 3),
  'words that begin bold': (length) => '**a '.repeat(length / 4),
  'words that begin and end slanted': (length) => '*a_'.repeat(length / 3),
  'links that never end': (length) => '[a]('.repeat(length / 4),
  'links in links': (length) =>
    '['.repeat(length / 2 - 10) + ']'.repeat(length / 2 - 10),
  'code that never ends': (length) => '`a``b'.repeat(length / 5),
  'a table of one line': (length) => '|a'.repeat(length / 2),
  'a table that is wide and high': (length) => {
    const row = `${'|a'.repeat(200)}|\n`;
    return `${row}${'|-'.repeat(200)}|\n${row.repeat(length / 402 - 3)}`;
  },
  'addresses that nobody uses': (length) => '[a]: b\n'.repeat(length / 7),
  'only spaces': (length) => ' '.repeat(length),
  'only line breaks': (length) => '\n'.repeat(length),
  'a block of code with only empty lines': (length) =>
    `\`\`\`\n${'\n'.repeat(length - 8)}\`\`\``,
  // As many signs as are still read, so the parser runs: then plain words up to the limit.
  'as many bold beginnings as are read': (length) =>
    '**a '.repeat((MOST_SIGNS - 10) / 2).padEnd(length, 'x '),
  'as many slanted beginnings as are read': (length) =>
    '*a_'.repeat((MOST_SIGNS - 10) / 2).padEnd(length, 'x '),
  'as many links as are read': (length) =>
    '[a]('.repeat(MOST_SIGNS - 10).padEnd(length, 'x '),
  'lists by indentation': (length) => byIndentation(length, ''),
  'lists by indentation in a quote': (length) => byIndentation(length, '> '),
  // Other signs and long runs that make the parser search again and again.
  'a! without a space': (length) => 'a!'.repeat(length / 2),
  'a<? without a space': (length) => 'a<?'.repeat(length / 3),
  'a<!A with spaces': (length) => 'a<!A '.repeat(length / 5),
  'www and only dots': (length) => `www.a${'.'.repeat(length - 5)}`,
  'links that never end, then one run': (length) =>
    '[a]('.repeat(MOST_SIGNS - 10).padEnd(length, 'x'),
  // As long runs as are still read, one after the other.
  'runs of a! that are read': (length) => inRuns('a!', length),
  'runs of dots that are read': (length) => inRuns('.', length, 'www.a'),
  'as many a<? as are read': (length) =>
    `${'a<?'.repeat(600)} `.repeat(4).padEnd(length, 'x '),
  'escaped signs': (length) => '\\- '.repeat(length / 3),
  'as many escaped signs as are read': (length) =>
    '\\- '.repeat(MOST_SIGNS - 10).padEnd(length, 'x '),
  'quotes that go on without their sign': (length) =>
    '> > a\nb\n'.repeat(length / 8),
  'lists in quotes that go on without their sign': (length) =>
    '> - a\nb\n'.repeat(length / 8),
  'as many such quotes as are read': (length) =>
    '> > a\nb\n'.repeat(MOST_LAZY - 2).padEnd(length, 'x '),
};
function byIndentation(length: number, before: string) {
  let text = '';
  for (let depth = 0; text.length + before.length + depth * 2 + 4 <= length;)
    text += `${before}${'  '.repeat(depth++)}- a\n`;
  return text.padEnd(length, 'x');
}
function inRuns(unit: string, length: number, start = '') {
  const run = start + unit.repeat((LONGEST_RUN - 10) / unit.length);
  return `${run} `.repeat(length / LONGEST_RUN + 1).slice(0, length);
}
for (const [name, make] of Object.entries(HOSTILE))
  test(`a text just under the limit does not hold up the page: ${name}`, () => {
    // With a clear sign of Markdown at both ends, so that it is read to its end.
    const text = `## A\n\n${make(LONGEST - 40)}\n\n**b** [c](https://c.example)`;
    expect(text.length).toBeLessThanOrEqual(LONGEST);
    expect(text.length).toBeGreaterThan(LONGEST * 0.95);
    const start = performance.now();
    const slice = fromMarkdown(text, schema);
    const took = performance.now() - start;
    console.log(`${name}: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(1_000);
    if (name === 'as many a<? as are read') {
      expect(slice?.content.child(1).textContent.trimEnd()).toBe(
        make(LONGEST - 40).trimEnd()
      );
      expect(slice?.content.lastChild?.textContent).toBe('b c');
    }
  }, 60_000);
