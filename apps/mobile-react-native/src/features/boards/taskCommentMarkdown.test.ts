import {
  type CommentInlineToken,
  parseCommentBlocks,
  parseCommentInline,
  summarizeCommentExcerpt,
} from './taskCommentMarkdown';

const text = (value: string): CommentInlineToken => ({
  type: 'text',
  text: value,
});
const link = (label: string, href: string, host: string) => ({
  type: 'link',
  label,
  href,
  openable: { scheme: 'https', host, href },
});

test('reads every kind of token in a line', () => {
  expect(
    parseCommentInline(
      'a **b** *c* ~~d~~ `e*` [f](https://f.test/x) ![ g ](h) <br/> </p> i'
    )
  ).toEqual([
    text('a '),
    { type: 'bold', text: 'b' },
    text(' '),
    { type: 'italic', text: 'c' },
    text(' '),
    { type: 'strike', text: 'd' },
    text(' '),
    { type: 'code', text: 'e*' },
    text(' '),
    link('f', 'https://f.test/x', 'f.test'),
    text(' '),
    { type: 'image', alt: 'g', src: 'h' },
    text(' '),
    { type: 'html', raw: '<br/>' },
    text(' '),
    { type: 'html', raw: '</p>' },
    text(' i'),
  ]);
  expect(parseCommentInline('')).toEqual([]);
});

test.each<[string, readonly unknown[]]>([
  // The label starts at the first bracket that can have one.
  ['[a [b](https://c.test)', [link('a [b', 'https://c.test', 'c.test')]],
  [
    '[a] [b](https://c.test)',
    [text('[a] '), link('b', 'https://c.test', 'c.test')],
  ],
  ['[](https://c.test)', [text('[](https://c.test)')]],
  ['![](c)', [{ type: 'image', alt: '', src: 'c' }]],
  ['[a](b c) *d*', [text('[a](b c) '), { type: 'italic', text: 'd' }]],
  ['[a]()', [text('[a]()')]],
  ['**a*b*', [text('*'), { type: 'italic', text: 'a' }, text('b*')]],
  ['***a***', [text('*'), { type: 'bold', text: 'a' }, text('*')]],
  ['2 * 3 < 4 ~ 5!', [text('2 * 3 < 4 ~ 5!')]],
  ['a ` b\n` c', [text('a ` b\n` c')]],
])('reads %j', (source, tokens) => {
  expect(parseCommentInline(source)).toEqual(tokens);
});

test('reads headings, quotes and lists', () => {
  expect(
    parseCommentBlocks(
      '##   Plan\n> *a*\n-  b\n12. c\n####### d\n#e\n-\n1.f\n# g\rh\r\n+ i'
    )
  ).toEqual([
    { type: 'heading', text: 'Plan' },
    { type: 'quote', tokens: [{ type: 'italic', text: 'a' }] },
    { type: 'listItem', marker: '•', tokens: [text('b')] },
    { type: 'listItem', marker: '12.', tokens: [text('c')] },
    { type: 'paragraph', tokens: [text('####### d')] },
    { type: 'paragraph', tokens: [text('#e')] },
    { type: 'paragraph', tokens: [text('-')] },
    { type: 'paragraph', tokens: [text('1.f')] },
    { type: 'paragraph', tokens: [text('# g\rh')] },
    { type: 'listItem', marker: '•', tokens: [text('i')] },
  ]);
});

/** The same tokens as one pattern, which is only fit for short lines. */
const TOKEN =
  /!\[[^\]]*\]\([^)\s]+\)|\[[^\]]+\]\([^)\s]+\)|`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|<\/?[a-zA-Z][^>\n]*>/g;

test('splits short lines where the pattern does', () => {
  const pieces = ['[', ']', '(', ')', '!', '*', '~', '`', '<', '>', '/'];
  pieces.push('a', ' ', '\n', '](', '**', '~~', '![');
  // A fixed sequence, so that a failure can be repeated.
  let seed = 1;
  const next = () => {
    seed = (seed * 48271) % 2147483647;
    return seed;
  };
  for (let round = 0; round < 20_000; round += 1) {
    let source = '';
    for (let count = next() % 14; count >= 0; count -= 1) {
      source += pieces[next() % pieces.length];
    }
    const kinds = parseCommentInline(source).filter(
      ({ type }) => type !== 'text'
    );
    expect({ source, count: kinds.length }).toEqual({
      source,
      count: source.match(TOKEN)?.length ?? 0,
    });
    const plain = parseCommentInline(source)
      .map((token) => (token.type === 'text' ? token.text : '\0'))
      .join('');
    expect(plain).toBe(source.replace(TOKEN, '\0'));
  }
});

/** The longest comment that the server stores. */
const MAX_COMMENT_LENGTH = 65_536;
const COMMENTS = 20;
const fill = (piece: string, start = '', end = '') =>
  start +
  piece
    .repeat(MAX_COMMENT_LENGTH / piece.length + 1)
    .slice(0, MAX_COMMENT_LENGTH - start.length - end.length) +
  end;

test.each([
  fill('['),
  fill('!['),
  fill('[x]('),
  fill('![x]('),
  fill('[', '', ']('),
  fill('<a'),
  fill('</a '),
  fill('*'),
  fill('**a'),
  fill('*a ', '', '\n'),
  fill('~~a'),
  fill('~'),
  fill('`'),
  fill('` ', '', '\n'),
  fill(' ', '#', 'a\rb'),
  fill(' ', '-', 'a\u2028b'),
  fill(' ', '1.', 'a\u2029b'),
  fill('\r', '#', 'a'),
  fill('1'),
  fill('| ', '|\n'),
  fill('-', '|\n|', 'a'),
])('reads many of the longest comments quickly: %#', (body) => {
  expect(body).toHaveLength(MAX_COMMENT_LENGTH);
  const start = Date.now();
  for (let count = 0; count < COMMENTS; count += 1) {
    parseCommentBlocks(body);
  }
  summarizeCommentExcerpt(body, 'en');
  expect(Date.now() - start).toBeLessThan(5_000);
});
