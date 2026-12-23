import { describe, expect, test } from 'bun:test';
import { getSchema, type JSONContent } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import { type Block, BLOCK_KINDS, newBlock, progressOf, readBlock, writeBlock } from '../src/ui/lib/entry/block';
import { plainText } from '../src/domain/plain-text';
import { asText } from '../src/ui/lib/entry/as-text';
import { openPage, pageExtensions } from '../src/ui/lib/entry/page';
import { linkTargets, readParts } from '../src/ui/lib/entry/parts';
import { quickest } from './quickest';

const fence = (info: string, body = '') => `\`\`\`${info}\n${body ? `${body}\n` : ''}\`\`\``;
const EXAMPLES: Record<(typeof BLOCK_KINDS)[number], string> = {
  timeline: fence('timeline Harbour library {group=month}', '- 18 Nov 2026: Signed the lease\n- 2 thg 12, 2026: Đo phòng đọc\n  - hai cửa sổ\n- No day yet'),
  chart: fence('chart Spending {type=line}', '| Month | Rent | Lamps \\| chairs |\n| --- | --- | --- |\n| Oct 2026 | $300 | $40 |\n| Nov 2026 | $320 |  |'),
  callout: fence('callout Bring a coat {tone=warning}', 'The hall is **cold**.\n\n- [[Harbour library]]'),
  facts: fence('facts', 'Địa chỉ: 12 Bến Cảng\nOpens: 2027-03-05\nPhone:'),
  progress: fence('progress Shelves', 'Reading room: 12 / 40\nCellar: 60%'),
  links: fence('links People', '- [[Lena Ortiz]]\n- [[Kofi Mensah]]'),
  file: fence('file Floor plan', 'name: plan.png\nid: raw-12'),
  section: `\`\`\`\`section Old notes {open=yes}\nBefore.\n\n${fence('progress', 'Inside: 1 / 2')}\n\`\`\`\``,
  records: fence('records Open tasks', 'From: Tasks (default-tasks)\nOnly status: todo\nRows: 5'),
  number: fence('number Guests', 'From: Contacts (default-contacts)\nCount: records'),
  upcoming: fence('upcoming', 'From: Events (default-events)\nDays: 7\nRows: 10'),
};

describe('a block', () => {
  for (const kind of BLOCK_KINDS) test(`${kind} is read and written as the same plain text`, () => {
    const block = readBlock(EXAMPLES[kind]);
    expect(block?.kind).toBe(kind);
    expect(writeBlock(block!)).toBe(EXAMPLES[kind]);
    const fresh = newBlock(kind, '18 Nov 2026');
    expect(readBlock(writeBlock(fresh))?.kind).toBe(kind);
  });
  test('typed values cannot leave their block', () => {
    const blocks: Block[] = [
      { kind: 'callout', title: 'A ``` title {tone=x}', options: { tone: 'tip', 'on click': 'x', bad: '}' }, text: '```\nhello\n```\n~~~~' },
      { kind: 'section', title: '', options: {}, text: '````\ninner\n````' },
      { kind: 'facts', title: 'x\ny', options: {}, rows: [{ label: 'a: b\n```', value: 'c\n```\nd' }] },
      { kind: 'links', title: '', options: {}, titles: ['a]] [[b\n```'] },
      { kind: 'chart', title: '', options: {}, head: ['a|b', 'c'], rows: [['x|y\n```', '1']] },
      { kind: 'timeline', title: '', options: {}, rows: [{ date: '18 Nov 2026', text: 'one\n```\ntwo' }] },
    ];
    for (const block of blocks) {
      const text = writeBlock(block);
      expect([text, readBlock(text)?.kind]).toEqual([text, block.kind]);
      expect(readParts(`Before\n\n${text}\n\nAfter`).filter((part) => part.type === 'block')).toHaveLength(1);
    }
  });
  test('that is broken, unknown or huge stays as its text', () => {
    const huge = (line: string, n: number) => Array.from({ length: n }, () => line).join('\n');
    for (const text of [
      fence('script x', 'alert(1)'), fence('facts', 'no colon here'), fence('chart', 'no table'), fence('progress', 'a: 1 / 2 / 3'), fence('links', '- https://example.com/x'),
      fence('file', 'id: ../../etc/passwd'), fence('file', 'src: https://example.com/a.png'), '```facts\na: b', fence('timeline', '1. one'),
      fence('facts', huge('a: b', 201)), fence('progress', huge('a: 1', 101)), fence('links', huge('- [[a]]', 101)), fence('timeline', huge('- 18 Nov 2026: x', 2_001)),
      fence('chart', `| a | b |\n| --- | --- |\n${huge('| x | 1 |', 501)}`), fence('constructor'), fence('__proto__'),
    ]) {
      expect([text.slice(0, 60), readBlock(text)]).toEqual([text.slice(0, 60), null]);
      expect(readParts(text).map((part) => part.raw).join('')).toBe(text);
    }
    expect(Object.getPrototypeOf(readBlock(fence('facts x {__proto__=y constructor=z}', 'a: b'))!.options)).toBeNull();
  });
  test('says how far something is, or nothing', () => {
    const at = (now: string, goal: string, comma = false) => progressOf({ label: '', now, goal }, comma)?.ratio ?? null;
    expect([at('12', '40'), at('60%', ''), at('$300', '$900'), at('50', '40'), at('-5', '10'), at('1.200', '2.400', true)]).toEqual([0.3, 0.6, 1 / 3, 1, 0, 0.5]);
    expect([at('12', ''), at('some', '40'), at('1', '0'), at('', '')]).toEqual([null, null, null, null]);
  });
});

describe('a page', () => {
  const schema = getSchema(pageExtensions());
  const open = async (text: string) => {
    const page = await openPage(text);
    if (!page) throw new Error(`Not opened as a page: ${text.slice(0, 60)}`);
    return { content: page.content, write: (content: JSONContent) => page.write(Node.fromJSON(schema, content)) };
  };
  const PAGES = [
    '', '\n', '  \n\n', 'One line', 'One line\n\n\n\nTwo\n', '\n\nLead\r\n\r\nWindows lines\r\n',
    '* star\n* list\n\n1) one\n2) two', 'Setext\n======\n\n__bold__ and _it_\n***\nnext', '- [ ] a\n- [X] b\n\n  loose',
    '| a | b |\n|---|:-:|\n| 1 | 2 |\n\nAfter', 'Text[^1]\n\n[^1]: note\n\n<div>html</div>\n\n<!-- hidden -->', '[ref]: https://example.com "T"\n\n[x][ref]',
    'Tiếng Việt: học, chữ, ngõ\n\n&amp; &lt;b&gt; a_b_c 2 < 3', '```js\nconst a = 1;\n```\n\n    indented', ...Object.values(EXAMPLES),
    `# T\n\n${Object.values(EXAMPLES).join('\n\n')}\n\nEnd`, '```facts\nnot closed: yes', '> quote\n> more\n\n![x](https://example.com/a.png)', 'a  \nb\\\nc', 'same\n\nsame\n\n\nsame',
  ];
  test('opened and saved without a change is byte for byte the same', async () => {
    for (const text of PAGES) { const page = await open(text); expect(page.write(page.content)).toBe(text); }
  });
  test('checklists are lists to write in, also after other text', async () => {
    const types = async (text: string) => { const page = await open(text); expect(page.write(page.content)).toBe(text); return page.content.content!.map((node) => node.type); };
    expect(await types('Two *earlier* offers.\n\n- [x] Ask\n- [ ] Door')).toEqual(['paragraph', 'taskList']);
    expect(await types('- [ ] a\n  - [x] b\n- [ ] c\n\n\nEnd\n')).toEqual(['taskList', 'paragraph']);
    expect(await types(`- [x] a\n\n${EXAMPLES.progress}\n\n- [ ] b  \n\nEnd`)).toEqual(['taskList', 'entryBlock', 'taskList', 'paragraph']);
  });
  test('writes only the part that changed', async () => {
    const text = `* old style\n\n\n${EXAMPLES.progress}\n\nText[^1]\n\n[^1]: note\n\nLast __one__\n`;
    const page = await open(text);
    const content = structuredClone(page.content);
    const at = content.content!.findIndex((node) => node.type === 'entryBlock');
    content.content![at]!.attrs!.raw = EXAMPLES.facts;
    expect(page.write(content)).toBe(text.replace(EXAMPLES.progress, EXAMPLES.facts));
  });
  test('moved, copied and removed parts keep their own text', async () => {
    const page = await open(`* one\n\n${EXAMPLES.links}\n\n__three__`);
    const [one, two, three] = page.content.content!;
    const write = (...content: typeof page.content.content & object) => page.write({ type: 'doc', content });
    expect(write(two!, one!, three!)).toBe(`${EXAMPLES.links}\n\n* one\n\n__three__`);
    expect(write(one!, two!, two!, three!)).toBe(`* one\n\n${EXAMPLES.links}\n\n${EXAMPLES.links}\n\n__three__`);
    expect(write(one!, three!)).toBe('* one\n\n__three__');
    expect(write()).toBe('');
  });
  test('a long entry opens and saves quickly', async () => {
    const text = `${Array.from({ length: 1_500 }, (_, at) => `Paragraph ${at} with **words**.`).join('\n\n')}\n\n${fence('timeline', Array.from({ length: 2_000 }, (_, at) => `- 18 Nov 2026: thing ${at}`).join('\n'))}`;
    const opened = await quickest(() => open(text));
    const saved = await quickest(() => opened.result.write(opened.result.content));
    expect(saved.result).toBe(text);
    expect(opened.ms).toBeLessThan(5_000);
    expect(saved.ms).toBeLessThan(500);
  });
});

describe('blocks in other places', () => {
  const all = Object.values(EXAMPLES).join('\n\n');
  test('a summary has their words and no signs', () => {
    const words = plainText(all);
    expect(words).not.toMatch(/```|\*\*|\[\[|\{|---|raw-12|(?:^| )- /);
    for (const part of ['Harbour library', '18 Nov 2026: Signed the lease', 'Bring a coat', 'The hall is cold.', 'Địa chỉ: 12 Bến Cảng', 'Kofi Mensah', 'plan.png', 'Inside: 1 / 2']) expect(words).toContain(part);
    expect(plainText('```js\n- a **b**\n```')).toBe('- a **b**');
  });
  test('an older version shows them as ordinary text', () => {
    const text = asText(`See [[Lena Ortiz|Lena]] and \`[[code]]\`.\n\n${all}`);
    expect(text).not.toMatch(/```|~~~|raw-12/);
    expect(text).toStartWith('See Lena and `[[code]]`.');
    for (const part of ['**Harbour library**', '- 18 Nov 2026: Signed the lease', '- **Reading room:** 12 / 40', '| Oct 2026 | $300 | $40 |', '**Inside:** 1 / 2']) expect(text).toContain(part);
    expect(asText('Just *text*\n\n```js\nx\n```\n')).toBe('Just *text*\n\n```js\nx\n```\n');
  });
  test('a footnote does not hide them', () => {
    const text = `Before[^1]\n\n${EXAMPLES.facts}\n\nAfter\n\n[^1]: The note`;
    const parts = readParts(text);
    expect(parts.map((part) => part.type)).toEqual(['text', 'block', 'text']);
    expect(parts.map((part) => part.raw).join('')).toBe(text);
    expect(linkTargets(text)(parts[0]!.raw)).toContain('[^1]: The note');
  });
});
