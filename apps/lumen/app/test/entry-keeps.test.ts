import { describe, expect, test } from 'bun:test';
import { Editor } from '@tiptap/core';
import { withBreaks } from '../src/ui/lib/entry/line-breaks';
import { type OpenPage, openPage, pageExtensions } from '../src/ui/lib/entry/page';

/** Each is one part of a page, written in the many ways people and other apps write Markdown. */
const PARTS: Record<string, string> = {
  'nested list': '* one\n    * two\n        * three\n* four',
  'numbered list': '3) three\n4) four\n   - inside\n5) five',
  'loose list': '- one\n\n- two\n\n  more of two\n- three',
  'code in a list': '- Steps\n\n  ```js\n  if (a) {\n      b();\n  }\n  ```\n- after',
  'code in a deep list': '1. first\n   - second\n\n     ~~~\n     keep   this\n       and this\n     ~~~',
  checklist: '- [ ] open\n  - [X] done\n- [x] also',
  'table with pipes': '| Name | Say \\| so |\n|:--|--:|\n| one | `a\\|b` |\n| two \\| three |  |',
  'table without edges': 'a | b\n--|:-:\n1 | 2',
  html: '<div class="x">\n  <b>bold</b> &amp; more\n</div>',
  'html in a line': 'Some <kbd>Ctrl</kbd> and <br> here',
  comment: '<!-- a hidden   note -->',
  'use of a footnote': 'Words with a note[^1] and[^long].',
  footnote: '[^1]: The first note.',
  'long footnote': '[^long]: Many words\n    and a second line',
  'link by name': 'See [the plan][Plan] and [plan].',
  'name of a link': '[plan]: https://example.com/plan "The plan"',
  fence: '~~~~python title="x"\ndef a():\n\treturn "```"\n~~~~',
  'indented code': '    four spaces\n      six spaces',
  'under a line': 'A heading\n=========',
  'closed heading': '## Another ##',
  signs: 'a __b__ _c_ ***d*** ~~e~~ `` f`g `` 2 * 3 < 4 & snake_case',
  escapes: '1\\. not a list, \\*not bold\\*, C:\\\\path, \\# no',
  entities: 'a&nbsp;b &copy; &lt;c&gt;',
  'line ends': 'one  \ntwo\\\nthree\nfour',
  quote: '> quote\n> > deeper\n>\n> - list',
  rule: '* * *',
  picture: '![A view](https://example.com/a.png "View") beside it',
  links: '<https://example.com> and https://example.com/a_b_c?d=1&e=2 and [x](<https://example.com/a b>)',
  wikilinks: 'With [[Lena Ortiz|Lena]] and [[Bến Cảng]]',
  'Vietnamese, one form': 'Tiếng Việt: học chữ ở ngõ nhỏ, đường Nguyễn Huệ'.normalize('NFC'),
  'Vietnamese, other form': 'Tiếng Việt: học chữ ở ngõ nhỏ, đường Nguyễn Huệ'.normalize('NFD'),
  'emoji and unseen characters': '👩‍👩‍👧 family\u200b and\u00a0space \ufeff end',
  'very long line': `${'A long line of ordinary words, *some* leaning. '.repeat(600)}End`,
  'long line without spaces': 'x'.repeat(30_000),
  block: '```facts Opening {tone=calm}\nĐịa chỉ: 12 Bến Cảng\nOpens:   2027-03-05\n```',
  'block with a block inside': '````section Old\nBefore\n\n```progress\nIn: 1 / 2\n```\n````',
  'broken block': '```chart Nothing {type=\nno table here\n```',
  'unknown block': '```rocket Go {fast=yes}\n- a: b\n```',
  math: '$$\nx_1 * y_2\n$$',
};
const FRONT = '---\ntitle: "A: b"\ntags:\n  - one\n  - two\n# note\n\ndate: 2026-12-24\n---';
const WORDS = 'Same *words*';
const names = Object.keys(PARTS);

/** The page's parts one after another with the same paragraph between them, written in two ways that look alike. */
function long(gap: (index: number) => string, front = '') {
  const parts = [...front ? [front] : [], ...names.flatMap((name, index) => [index % 2 ? WORDS : WORDS.replaceAll('*', '_'), PARTS[name]!]), WORDS];
  return { parts, gaps: parts.map((_, index) => gap(index)) };
}
const join = ({ parts, gaps }: { parts: string[]; gaps: string[] }) => parts.map((part, index) => part + gaps[index]).join('');
const windows = ({ parts, gaps }: { parts: string[]; gaps: string[] }) => ({ parts: parts.map((part) => part.replace(/\n/g, '\r\n')), gaps: gaps.map((gap) => gap.replace(/\n/g, '\r\n')) });

function edit(page: OpenPage) {
  const editor = new Editor({ element: null, extensions: pageExtensions(), content: page.content });
  expect(page.start(editor.state.doc)).toBe(true);
  return editor;
}
/** Types a word into one part, where its first text is. False when there is nothing to type in, as in a line across. */
function type(editor: Editor, index: number, word: string) {
  let at = 0;
  for (let before = 0; before < index; before++) at += editor.state.doc.child(before).nodeSize;
  const node = editor.state.doc.child(index);
  if (node.isAtom) {
    const raw = node.attrs.raw as string | undefined;
    if (raw === undefined) return false;
    editor.view.dispatch(editor.state.tr.setNodeAttribute(at, 'raw', raw.replace(/[\p{L}\p{N}](?![\s\S]*[\p{L}\p{N}])/u, `$&${word}`)));
    return true;
  }
  let place = -1;
  node.descendants((child, inside) => { if (child.isText && place < 0) place = at + 1 + inside + 1; });
  if (place < 0) return false;
  editor.view.dispatch(editor.state.tr.insertText(word, place));
  return true;
}
/** Removes the word again, so the part is what it was but no longer the very same one. */
function takeBack(editor: Editor, word: string) {
  const { doc, tr } = editor.state;
  doc.descendants((node, at) => {
    if (node.text?.includes(word)) tr.delete(at + node.text.indexOf(word), at + node.text.indexOf(word) + word.length);
    else if (typeof node.attrs.raw === 'string' && node.attrs.raw.includes(word)) tr.setNodeAttribute(at, 'raw', node.attrs.raw.replace(word, ''));
  });
  editor.view.dispatch(tr);
}
/** The words of a part. `[X]` and `[x]` are the same tick. */
const wordsOf = (text: string) => text.replace(/&nbsp;/g, ' ').replace(/^(\s*[-*+] )\[X\]/gm, '$1[x]').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Changes each part in turn. All that stands before and after it must stay the same, and so must its own other words. */
async function changeEach(made: { parts: string[]; gaps: string[] }) {
  const source = join(made);
  const page = await openPage(source);
  expect(page?.content.content).toHaveLength(made.parts.length);
  let changed = 0;
  // Every part is tried before anything is said, so one run shows all that is wrong.
  const wrong: [part: string, what: string, found?: string][] = [];
  made.parts.forEach((part, index) => {
    const name = part.slice(0, 40);
    const editor = edit(page!);
    if (type(editor, index, 'QZQ')) {
      changed++;
      const before = join({ parts: made.parts.slice(0, index), gaps: made.gaps.slice(0, index) });
      const after = made.gaps[index]! + join({ parts: made.parts.slice(index + 1), gaps: made.gaps.slice(index + 1) });
      const result = page!.write(editor.state.doc);
      const inside = result.slice(before.length, result.length - after.length);
      if (!result.startsWith(before)) wrong.push([name, 'changed before it']);
      if (!result.endsWith(after)) wrong.push([name, 'changed after it']);
      if (!inside.includes('QZQ')) wrong.push([name, 'the word is not in it', inside.slice(0, 200)]);
      if (wordsOf(inside.replace('QZQ', '')).join(' ') !== wordsOf(part).join(' ')) wrong.push([name, 'lost words', inside.slice(0, 200)]);
      if (part.includes('\n') && /(^|[^\r])\n/.test(inside) === part.includes('\r\n') && inside.includes('\n')) wrong.push([name, 'other line breaks', inside.slice(0, 200)]);
      takeBack(editor, 'QZQ');
      if (page!.write(editor.state.doc) !== source) wrong.push([name, 'not the same again']);
    }
    editor.destroy();
  });
  expect(wrong).toEqual([]);
  expect(changed).toBe(made.parts.length - 1);
}

describe('changing one word leaves everything else byte for byte the same', () => {
  test('with one empty line between parts and no line break at the end', () => changeEach(long((index) => index === names.length * 2 ? '' : '\n\n')), 120_000);
  test('with front matter, uneven space and a line break at the end', () => changeEach(long((index) => ['\n\n', '\n\n\n', '  \n\n', '\n \t\n\n\n'][index % 4]!, FRONT)), 120_000);
  test('with Windows line breaks', () => changeEach(windows(long(() => '\n\n', FRONT))), 120_000);
  test('with both kinds of line breaks', () => {
    const plain = long(() => '\n\n');
    const other = windows(plain);
    return changeEach({ parts: plain.parts.map((part, index) => index % 3 ? part : other.parts[index]!), gaps: plain.gaps.map((gap, index) => index % 2 ? gap : other.gaps[index]!) });
  }, 120_000);
  test('for every kind of text alone, first and last', async () => {
    for (const name of names) for (const [before, after] of [['', ''], ['\n\n', '\n'], ['First\n\n', '\r\n\r\nLast']] as const) {
      const source = before + PARTS[name]! + after;
      const page = await openPage(source);
      const editor = edit(page!);
      expect([name, page!.write(editor.state.doc) === source]).toEqual([name, true]);
      if (type(editor, before.trim() ? 1 : 0, 'QZQ')) {
        const result = page!.write(editor.state.doc);
        expect([name, result.startsWith(before), result.endsWith(after), result.includes('QZQ')]).toEqual([name, true, true, true]);
      }
      editor.destroy();
    }
  }, 120_000);
  test('for text that is never closed', async () => {
    for (const end of ['```facts\na: b\n\n* not a list', '~~~\nopen\n\n\n  code', '<!-- open\n\nstill', '<div>\nopen', '````section X\n```facts\na: b\n```', '| a | b |\n|---', '[^1]: open', '---\ntitle: x\n\nno end', '**open', '[x](https://example.com']) {
      const source = `* one\n\n${WORDS}\n\n\n${end}`;
      const page = await openPage(source);
      const editor = edit(page!);
      type(editor, 0, 'QZQ');
      expect(page!.write(editor.state.doc)).toBe(`- oQZQne\n\n${WORDS}\n\n\n${end}`);
      editor.destroy();
    }
  });
});

test('typing in a text box keeps the line breaks that were there', () => {
  const text = 'a\r\n\r\nb\nc\r\nd';
  expect(withBreaks(text, 'a\n\nb\nc\nd')).toBe(text);
  expect(withBreaks(text, 'a\n\nbX\nc\nd')).toBe('a\r\n\r\nbX\nc\r\nd');
  expect(withBreaks(text, 'a\n\nb\nc\n\nd')).toBe('a\r\n\r\nb\nc\r\n\r\nd');
  expect(withBreaks(text, 'a\nb\nc\nd')).toMatch(/^a\r\nb\nc\r\nd$/);
  expect([withBreaks(text, ''), withBreaks('', 'x\ny'), withBreaks('\r\n', '\n\n')]).toEqual(['', 'x\ny', '\r\n\r\n']);
});

describe('what the page writes', () => {
  test('keeps the spaces in code inside a list', async () => {
    const page = await openPage(PARTS['code in a list']!);
    const editor = edit(page!);
    type(editor, 0, 'Q');
    const again = await openPage(page!.write(editor.state.doc));
    expect(JSON.stringify(again!.content)).toContain(JSON.stringify('if (a) {\n    b();\n}'));
    editor.destroy();
  });
  test('two changes keep the space between them', async () => {
    const page = await openPage('* one\n\n\n\n* * *\n__two__\n\n\nthree\n');
    const editor = edit(page!);
    type(editor, 2, 'Q');
    type(editor, 3, 'Q');
    expect(page!.write(editor.state.doc)).toBe('* one\n\n\n\n* * *\n**tQwo**\n\n\ntQhree\n');
    editor.destroy();
  });
  test('parts that look alike keep their own text when one is moved or removed', async () => {
    const page = await openPage('__a__\n\n**a**\n\n* a\n\nx\n\n- a');
    const editor = edit(page!);
    const { doc, tr } = editor.state;
    editor.view.dispatch(tr.delete(0, doc.child(0).nodeSize));
    expect(page!.write(editor.state.doc)).toBe('**a**\n\n* a\n\nx\n\n- a');
    editor.destroy();
  });
  test('is refused when the editor made something else of the text', async () => {
    const page = await openPage('One\n\nTwo');
    const editor = new Editor({ element: null, extensions: pageExtensions(), content: { type: 'doc', content: [page!.content.content![0]!, { type: 'paragraph' }] } });
    expect(page!.start(editor.state.doc)).toBe(false);
    editor.destroy();
  });
  test('hostile text opens without a long wait', async () => {
    const texts = [`${'-'.repeat(40_000)}x`, `|${' -'.repeat(20_000)}x`, '['.repeat(5_000), '> '.repeat(300) + 'deep', '`'.repeat(20_000) + 'a', `---\n${'a: b\n'.repeat(5_000)}`];
    const opened = async (text: string) => {
      const start = performance.now();
      const page = await openPage(text);
      const took = performance.now() - start;
      if (page) { const editor = edit(page); expect(page.write(editor.state.doc) === text).toBe(true); editor.destroy(); }
      return took;
    };
    for (const text of texts) expect([text.slice(0, 20), await opened(text) < 5_000]).toEqual([text.slice(0, 20), true]);
    // Four times the length may take sixteen times as long, not sixty-four, which would be growth with the cube.
    // How fast the computer is does not matter for that, and the best of three leaves out a pause of its own.
    const took: (readonly [number, number])[] = [];
    for (let turn = 0; turn < 3; turn += 1) took.push([await opened('*a '.repeat(750)), await opened('*a '.repeat(3_000))] as const);
    const best = (at: 0 | 1) => Math.min(...took.map((pair) => pair[at]));
    expect(best(1) / best(0)).toBeLessThan(40);
    expect(best(1)).toBeLessThan(20_000);
  }, 180_000);

  test('an opening block that never closes, with many indented lines, is read at once', async () => {
    const start = performance.now();
    await openPage(`---\nname: x\n${'    word\n'.repeat(2_000)}`);
    expect(performance.now() - start).toBeLessThan(5_000);
  }, 20_000);
});
