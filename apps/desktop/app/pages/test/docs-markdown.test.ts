import { expect, spyOn, test } from 'bun:test';
import type { JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { en, vi } from '../src/ui/app/texts/docs';
import { textSchema } from '../src/ui/components/formatted-text/extensions';
import {
  blocksOf,
  isCrowded,
  LONGEST,
  isSameElsewhere,
  MOST_SIGNS,
} from '../src/ui/components/formatted-text/markdown';
import { toMarkdown } from '../src/ui/components/formatted-text/to-markdown';
import {
  ANSWERS,
  LOST,
  markdownFile,
} from '../src/ui/routes/docs/markdown-file';
import { openDoc } from '../src/ui/routes/docs/text';

const schema = textSchema();
const t = (text: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text,
  ...(marks.length && { marks: marks.map((type) => ({ type })) }),
});
const node = (type: string, ...content: JSONContent[]): JSONContent => ({
  type,
  content,
});
const p = (...all: (string | JSONContent)[]) =>
  node(
    'paragraph',
    ...all.map((one) => (typeof one === 'string' ? t(one) : one))
  );
const li = (...all: JSONContent[]) => node('listItem', ...all);
/** As the page saves it: opened from what is stored. */
function save(content: JSONContent[], title = '') {
  const opened = openDoc(JSON.stringify({ type: 'doc', content }));
  if (opened.is !== 'good') throw new Error(opened.is);
  return toMarkdown(title, opened.content.page!, ({ attrs }) =>
    String(attrs?.label ?? 'Part')
  );
}
const file = (...content: JSONContent[]) => save(content).text;
const plain = (nodes: JSONContent[]): string =>
  schema
    .nodeFromJSON({ type: 'doc', content: nodes })
    .textBetween(
      0,
      schema.nodeFromJSON({ type: 'doc', content: nodes }).content.size,
      '\n',
      '\n'
    );

test('each part has its own form in the file', () => {
  const { text, lost } = save(
    [
      { ...node('heading', t('Nước dùng')), attrs: { level: 2 } },
      p('Xương ', t('bò', 'bold'), ' và ', t('gà', 'italic'), '.'),
      node(
        'bulletList',
        li(p('gừng'), node('orderedList', li(p('một')), li(p('hai')))),
        li(p('quế'))
      ),
      node(
        'taskList',
        { ...node('taskItem', p('mua')), attrs: { checked: true } },
        { ...node('taskItem', p('nấu')), attrs: { checked: false } }
      ),
      node('blockquote', p('eins'), p('zwei')),
      {
        ...node('codeBlock', t('let a = "*b*";\n```')),
        attrs: { language: 'js' },
      },
      node('horizontalRule'),
      node(
        'table',
        node(
          'tableRow',
          node('tableHeader', p('a')),
          node('tableHeader', p('b'))
        ),
        node(
          'tableRow',
          node('tableCell', p('1|2')),
          node('tableCell', p('x', { type: 'hardBreak' }, 'y'))
        )
      ),
      p({
        ...t('web'),
        marks: [{ type: 'link', attrs: { href: 'https://a.example/x' } }],
      }),
    ],
    'Phở'
  );
  expect(text).toBe(
    `# Phở

## Nước dùng

Xương **bò** và *gà*.

- gừng
  1. một
  2. hai
- quế

* [x] mua
* [ ] nấu

> eins
>
> zwei

\`\`\`\`js
let a = "*b*";
\`\`\`
\`\`\`\`

---

| a | b |
| --- | --- |
| 1\\|2 | x<br>y |

[web](https://a.example/x)
`
  );
  expect(lost).toEqual([]);
});
test('every letter comes back as it was typed', () => {
  for (const words of [
    'Tiếng Việt: ăn quả nhớ kẻ trồng cây 😀',
    'a * b * c and *not italic*',
    'snake_case __init__ ~~x~~ `code` \\ back',
    '# no heading',
    '#',
    '- no list',
    '+ no list',
    '1. no list',
    '2) no list',
    '> no quote',
    '---',
    '===',
    '```',
    '| a | b |',
    '<b>no bold</b> <!-- a --> &amp; & &lt;',
    '[a](https://a.example) ![b](https://a.example/b.png) [c]: x',
    'https://a.example/a_b_c?d=*e* and me@a.example',
    '    four spaces before',
    'C# and F#',
    '!',
    '\\',
    '*',
    'a\\*b',
  ]) {
    const text = file(p(words));
    expect([words, plain(blocksOf(text)).replaceAll('\u00a0', ' ')]).toEqual([
      words,
      words,
    ]);
    const heading = file({ ...node('heading', t(words)), attrs: { level: 2 } });
    const [back] = blocksOf(heading);
    expect([
      back?.type,
      plain([back!]).replaceAll('\u00a0', ' ').trim(),
    ]).toEqual(['heading', words.trim()]);
  }
  // Nothing is added where nobody could mistake it.
  expect(file(p('5 * 3 - 2 = 13, snake_case & C#'))).toBe(
    '5 * 3 - 2 = 13, snake_case & C#\n'
  );
});
test('no reader finds HTML, a picture or a hidden address in typed words', () => {
  for (const [words, inFile] of [
    ['<b>x</b>', '\\<b>x\\</b>'],
    ['<!-- a -->', '\\<!-- a -->'],
    ['<div', '\\<div'],
    ['![b](https://a.example/b_c.png)', '!\\[b](https://a.example/b_c.png)'],
    ['[c]: https://a.example', '\\[c]: https://a.example'],
    ['[b](javascript:alert(1))', '\\[b](javascript:alert(1))'],
  ] as const) {
    const heading = { ...node('heading', t(words)), attrs: { level: 2 } };
    const table = node(
      'table',
      node('tableRow', node('tableHeader', p(words))),
      node('tableRow', node('tableCell', p(words)))
    );
    expect([
      file(p(words)),
      file(heading),
      file(table),
      file(node('bulletList', li(p(words)))),
    ]).toEqual([
      `${inFile}\n`,
      `## ${inFile}\n`,
      `| ${inFile} |\n| --- |\n| ${inFile} |\n`,
      `- ${inFile}\n`,
    ]);
  }
});
test('no reader finds HTML in the address of a link that is its own words', () => {
  const own = (address: string) => ({
    ...t(address),
    marks: [{ type: 'link', attrs: { href: address } }],
  });
  for (const address of [
    'https://a.example/<script>alert(1)</script>',
    'https://a.example/<img/src=https://b.example/x.png>',
  ]) {
    const heading = { ...node('heading', own(address)), attrs: { level: 2 } };
    const table = node(
      'table',
      node('tableRow', node('tableHeader', p(own(address)))),
      node('tableRow', node('tableCell', p(own(address))))
    );
    for (const [part, words] of [
      [p(own(address)), address],
      [heading, address],
      [table, `${address}\n${address}`],
    ] as const) {
      const text = file(part);
      expect([isSameElsewhere(text), plain(blocksOf(text))]).toEqual([
        true,
        words,
      ]);
    }
  }
  expect(file(p(own('https://a.example/a_b?c=d-e')))).toBe(
    'https://a.example/a_b?c=d-e\n'
  );
});
test('an address that may not be linked is written as words only', () => {
  const link = {
    ...t('x'),
    marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
  };
  const table = node(
    'table',
    node('tableRow', node('tableHeader', p(link))),
    node('tableRow', node('tableCell', p(link)))
  );
  // Past the cleaning of a stored text, as if it had let the address through.
  for (const [part, text] of [
    [p(link), 'x\n'],
    [table, '| x |\n| --- |\n| x |\n'],
  ] as const)
    expect(toMarkdown('', { type: 'doc', content: [part] }, () => '')).toEqual({
      text,
      lost: ['look'],
    });
});
test('a line sign after backslashes stays in its cell', () => {
  for (const words of ['a\\|b', 'a\\\\|b'])
    for (const marks of [[], ['code']]) {
      const { text, lost } = save([
        node(
          'table',
          node(
            'tableRow',
            node('tableHeader', p('h')),
            node('tableHeader', p('i'))
          ),
          node(
            'tableRow',
            node('tableCell', p(t(words, ...marks))),
            node('tableCell', p('x'))
          )
        ),
      ]);
      // Code with one backslash there has no form in a table: the letters stay, and it is said.
      const isLost = marks.length > 0 && words === 'a\\|b';
      expect([plain(blocksOf(text)), lost]).toEqual([
        `h\ni\n${words}\nx`,
        isLost ? ['look'] : [],
      ]);
    }
});
test('a sign before a link makes no picture of it, and no box to tick appears', () => {
  const link = {
    ...t('b'),
    marks: [{ type: 'link', attrs: { href: 'https://a.example' } }],
  };
  expect(save([p('Oh!', link)])).toEqual({
    text: 'Oh\\![b](https://a.example)\n',
    lost: [],
  });
  expect(file(node('bulletList', li(p('[ ] a')), li(p('[x] b'))))).toBe(
    '- \\[ ] a\n- \\[x] b\n'
  );
});
test('marks that no reader would see give way to the words, and it is said', () => {
  const { text, lost } = save([p('a', t('"b"', 'bold'), 'c')]);
  expect([plain(blocksOf(text)), lost]).toEqual(['a"b"c', ['look']]);
  expect(save([p(t(' a ', 'bold'), t('b', 'bold', 'italic'))])).toEqual({
    text: '\u00a0**a *b***\n',
    lost: [],
  });
});
test('what a file can not hold is named, and its words stay', () => {
  const lostIn = (...content: JSONContent[]) => save(content);
  expect(lostIn(p(t('a', 'underline')))).toEqual({
    text: 'a\n',
    lost: ['look'],
  });
  const mention = {
    type: 'mention',
    attrs: { userId: 'secret-id', label: '@Lan' },
  };
  expect(lostIn(p('Chào ', mention))).toEqual({
    text: 'Chào @Lan\n',
    lost: ['kept'],
  });
  const picture = {
    type: 'image',
    attrs: { src: 'https://a.example/secret.png', label: 'Picture' },
  };
  expect(lostIn(picture)).toEqual({ text: 'Picture\n', lost: ['kept'] });
  expect(
    lostIn(
      node(
        'details',
        node('detailsSummary', t('More')),
        node('detailsContent', p('b'))
      )
    )
  ).toEqual({ text: 'More\n\nb\n', lost: ['toggle'] });
  expect(
    lostIn(
      node('taskList', {
        ...node('taskItem', p('a')),
        attrs: { checked: 'indeterminate' },
      })
    )
  ).toEqual({ text: '- [ ] a\n', lost: ['half'] });
  const wide = { ...node('tableHeader', p('a')), attrs: { colspan: 2 } };
  const cells = node(
    'tableRow',
    node('tableCell', p('b'), p('c')),
    node('tableCell', p('d'))
  );
  expect(lostIn(node('table', node('tableRow', wide), cells))).toEqual({
    text: '| a |  |\n| --- | --- |\n| b<br>c | d |\n',
    lost: ['table'],
  });
});
test('an empty document is an empty file, and a very long one is whole', () => {
  expect(save([])).toEqual({ text: '', lost: [] });
  expect(save([], 'Phở').text).toBe('# Phở\n');
  const lines = Array.from(
    { length: 12_000 },
    (_, n) => `Dòng ${n}: phở *bò* số ${n}`
  );
  const started = performance.now();
  const text = file(...lines.map((words) => p(words)));
  expect(performance.now() - started).toBeLessThan(5_000);
  expect(plain(blocksOf(text)).split('\n')).toEqual(lines);
});
test('a paragraph full of signs does not hold up saving', () => {
  const words = '**a '.repeat(50_000).trim();
  const started = performance.now();
  const text = file(p(words));
  expect(performance.now() - started).toBeLessThan(1_000);
  expect(text.startsWith('\\*\\*a \\*\\*a ')).toBe(true);
}, 60_000);
test('saving checks the size of each escaped paragraph before parsing it', () => {
  const words = '**a '
    .repeat((MOST_SIGNS - 10) / 2)
    .padEnd(LONGEST, 'x ')
    .trim();
  // The original fits, but escaping it adds both signs and characters.
  // Check what reaches the parser even on a fast machine.
  const { Lexer } = new MarkdownManager({ extensions: [] }).instance;
  const parse = spyOn(Lexer.prototype, 'lex');
  try {
    const started = performance.now();
    const text = file(p(words));
    const took = performance.now() - started;
    // Force escaping by starting with a complete pair of bold markers.
    const prefix = '**bold** ';
    const marked = prefix + words.slice(prefix.length);
    const escaped = file(p(marked));
    expect(escaped).toBe(marked.replaceAll('*', '\\*') + '\n');
    expect(parse).toHaveBeenCalledWith(words);
    for (const [input] of parse.mock.calls) {
      expect(input.length).toBeLessThanOrEqual(LONGEST);
      expect(isCrowded(input)).toBe(false);
    }
    expect(text).toBe(words + '\n');
    // A slow hosted Mac took just over two seconds for the allowed parses.
    expect(took).toBeLessThan(5_000);
  } finally {
    parse.mockRestore();
  }
}, 60_000);
for (const [name, words] of [
  ['quotes', '> '.repeat(99_990).trim()],
  ['numbers', '1. '.repeat(66_000).trim()],
  ['dashes', `${'- '.repeat(99_990)}x`],
  // Short enough that its escaped form is read.
  ['quotes that are read', '> '.repeat(66_000).trim()],
] as const)
  test(`a paragraph that looks deeply nested is saved soon: ${name}`, () => {
    const started = performance.now();
    const text = file(p(words));
    const took = performance.now() - started;
    console.log(`saving ${name} in each other: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(2_000);
    expect(text.length).toBeGreaterThan(words.length);
  }, 60_000);
test('lines that begin like a quote and then do not are saved soon', () => {
  const br = { type: 'hardBreak' };
  const lines = Array.from({ length: 16_000 }, () => ['> > a', br, 'b', br]);
  const started = performance.now();
  const text = file(p(...lines.flat()));
  const took = performance.now() - started;
  console.log(`saving quotes that go on: ${Math.round(took)} ms`);
  expect(took).toBeLessThan(2_000);
  expect(text.length).toBeGreaterThan(100_000);
}, 60_000);
test('the file is the title and the text on the screen, as UTF-8', () => {
  const content = openDoc(
    JSON.stringify({ type: 'doc', content: [p('Ăn quả')] })
  );
  if (content.is !== 'good') throw new Error(content.is);
  const { bytes } = markdownFile(
    { title: 'Phở', content: content.content },
    () => ''
  );
  expect(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).toBe(
    '# Phở\n\nĂn quả\n'
  );
});
test('every answer and every lost part has words of its own in both languages', () => {
  for (const names of [Object.values(ANSWERS), Object.values(LOST)])
    for (const texts of [en, vi])
      expect(new Set(names.map((name) => texts[name])).size).toBe(names.length);
});
