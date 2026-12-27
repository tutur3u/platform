import type { JSONContent } from '@tiptap/core';
import { colour } from './clean';
import { KEPT_BLOCK, KEPT_INLINE, KEPT_MARKS } from './kept';
import {
  blocksOf,
  isAddress,
  isCrowded,
  isSameElsewhere,
  LONGEST,
} from './markdown';

/** What a Markdown file can't hold. The words of it are in the file all the same. */
export type Lost = 'look' | 'toggle' | 'kept' | 'table' | 'half';
interface Work {
  lost: Set<Lost>;
  /** The words that stand on the page for a part that it can't show. */
  kept: (node: JSONContent) => string;
}

const TOGETHER = ['link', 'bold', 'italic', 'strike', 'code'] as const;
const SIGN = { bold: '**', italic: '*', strike: '~~' } as const;
/** Without one of these, a line can only be read in one way. */
const SPECIAL = /[\\`*_~[\]<>&#|=+-]|^\s*\d+[.)]|:\/\/|www\.|@/m;
const escaped = (text: string) =>
  text
    .replace(/[\\`*_~[\]<>#|=+-]|!$/g, '\\$&')
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');
/** Enough against HTML, pictures and links, and an address in the words stays whole. */
const opened = (text: string) =>
  text.replace(/[\\[<]|!$/g, '\\$&').replace(/&(?=#?\w+;)/g, '&amp;');

const has = (node: JSONContent, mark: string) =>
  node.marks?.some(({ type }) => type === mark) ?? false;
const isShown = (value: unknown) => colour(value) !== null;

/** A sign around words, without the spaces at their ends: with those, no reader takes it for a sign. */
function around(sign: string, words: string): string {
  const [, before = '', inner = '', after = ''] =
    /^(\s*)([\s\S]*?)(\s*)$/.exec(words) ?? [];
  return inner ? `${before}${sign}${inner}${sign}${after}` : words;
}
function code(text: string): string {
  const longest = Math.max(
    0,
    ...(text.match(/`+/g) ?? []).map(({ length }) => length)
  );
  const fence = '`'.repeat(longest + 1);
  const room = /^`|`$|^ .* $/.test(text) ? ' ' : '';
  return `${fence}${room}${text}${room}${fence}`;
}
const address = (href: unknown) =>
  String(href).replace(
    /[\s()<>\\]/g,
    (sign) => `%${sign.charCodeAt(0).toString(16).padStart(2, '0')}`
  );
/** An address that can stand in a file as it is: no letter of it needs a sign. */
const isBare = (text: string) =>
  /^(?:https?:\/\/|mailto:)[\p{L}\p{N}./?#=&%:@+,;_-]*$/u.test(text) &&
  !/&#?\w+;/.test(text);

interface How {
  signed: (text: string) => string;
  isPlain: boolean;
  lineBreak: string;
}
function words(nodes: JSONContent[], how: How, work: Work, level = 0): string {
  const mark = TOGETHER[level];
  if (!mark)
    return nodes
      .map(({ type, text = '', attrs }) => {
        if (type === 'hardBreak') return how.lineBreak;
        if (type === KEPT_INLINE) {
          work.lost.add('kept');
          return escaped(work.kept(attrs?.node as JSONContent));
        }
        return how.signed(text);
      })
      .join('');
  let all = '';
  for (let from = 0; from < nodes.length;) {
    const isIn = has(nodes[from]!, mark);
    const href = nodes[from]!.marks?.find(({ type }) => type === 'link')?.attrs
      ?.href;
    let to = from + 1;
    while (
      to < nodes.length &&
      has(nodes[to]!, mark) === isIn &&
      (mark !== 'link' ||
        nodes[to]!.marks?.find(({ type }) => type === 'link')?.attrs?.href ===
          href)
    )
      to++;
    const run = nodes.slice(from, to);
    from = to;
    if (mark === 'code' && isIn)
      all += code(run.map(({ text = ' ' }) => text).join(''));
    else {
      const inner = words(run, how, work, level + 1);
      if (!isIn) all += inner;
      else if (mark === 'link') {
        const text = run.map((node) => node.text ?? '').join('');
        // Only its words: a file must not hold a link that Docs itself would not open.
        if (!isAddress(href)) {
          work.lost.add('look');
          all += inner;
        } else
          all +=
            text === href && isBare(text)
              ? text
              : `[${inner}](${address(href)})`;
      } else if (mark !== 'code')
        all += how.isPlain ? inner : around(SIGN[mark], inner);
    }
  }
  return all;
}

/** What a reader gets from one line: its letters, each with its marks. Spaces at the ends of a line say nothing. */
function heard(nodes: JSONContent[]): string {
  const parts: [string, string][] = [];
  for (const node of nodes) {
    const marks = (['bold', 'italic', 'strike', 'code'] as const)
      .filter((mark) => has(node, mark))
      .join();
    const text = node.type === 'hardBreak' ? '\n' : (node.text ?? '');
    for (const word of text.split(/(\s+)/)) {
      if (!word) continue;
      // Nobody sees whether a space is bold.
      parts.push([/^\s/.test(word) ? '' : marks, word.replace(/ *\n */, '\n')]);
    }
  }
  const joined: [string, string][] = [];
  for (const [marks, text] of parts) {
    const last = joined.at(-1);
    if (last?.[0] === marks) last[1] += text;
    else joined.push([marks, text]);
  }
  return JSON.stringify(joined);
}

/** The words of one block in one piece. Signs are added only where a reader would take a letter for something else. */
function line(node: JSONContent, work: Work, lineBreak = '  \n'): string {
  const nodes = [...(node.content ?? [])];
  while (nodes.at(-1)?.type === 'hardBreak') nodes.pop();
  for (const { marks = [] } of nodes)
    for (const { type, attrs } of marks)
      if (
        ['underline', 'subscript', 'superscript', KEPT_MARKS].includes(type) ||
        type === 'highlight' ||
        (type === 'textStyle' &&
          (isShown(attrs?.color) || isShown(attrs?.backgroundColor)))
      )
        work.lost.add('look');
  const write = (signed: How['signed'], isPlain = false) =>
    words(nodes, { signed, isPlain, lineBreak }, work)
      // A reader leaves out the spaces before a line, but not these.
      .replace(/^[ \t]+/gm, (room) =>
        '\u00a0'.repeat(room.replaceAll('\t', '    ').length)
      )
      .trimEnd();
  const plain = write((text) => text);
  const isSimple =
    nodes.every(({ type, marks }) => type === 'text' && !marks?.length) &&
    !SPECIAL.test(plain);
  if (isSimple) return plain;
  const wanted = heard(
    nodes.map((one) =>
      one.type === KEPT_INLINE
        ? { ...one, text: work.kept(one.attrs?.node as JSONContent) }
        : one
    )
  );
  const fits = (written: string) => {
    const text = written.replaceAll('<br>', '  \n');
    // A form that would hold up the reader isn't tried. In the end every letter gets its sign.
    if (text.length > LONGEST || isCrowded(text)) return false;
    const [first, ...more] = blocksOf(text);
    if (more.length || first?.type !== 'paragraph') return !written && !first;
    const same = (nodesNow: JSONContent[]) =>
      heard(nodesNow).replaceAll('\u00a0', ' ').trim();
    return (
      same(first.content ?? []) === wanted.replaceAll('\u00a0', ' ').trim() &&
      // At the start of a list item, this would be a box to tick.
      !/^\[[ x]\]\s/i.test(text) &&
      isSameElsewhere(text)
    );
  };
  if (fits(plain)) return plain;
  // As few signs as it takes.
  for (const signed of [opened, escaped]) {
    const text = write(signed);
    if (fits(text)) return text;
  }
  // For example a bold sign in the middle of a word. The words count more than their look.
  if (nodes.some(({ marks }) => marks?.length)) work.lost.add('look');
  return write(escaped, true);
}

const indented = (text: string, room: string) =>
  text.replace(/\n(?=[^\n])/g, `\n${room}`);

/** A line sign after an odd number of backslashes. */
const ODD_BEFORE_LINE = /(?<!\\)(?:\\\\)*\\\|/;
/**
 * A table takes one backslash away before each line sign, also in code, and reads the sign as a column line after an even
 * number of them. So code with an odd number of backslashes before it can't be written as code there.
 */
function fitsCell(part: JSONContent, work: Work): JSONContent {
  const { content = [] } = part;
  const isCode = content.some((one) => has(one, 'code'));
  const words = content.map(({ text = '' }) => text).join('');
  if (!isCode || !ODD_BEFORE_LINE.test(words)) return part;
  work.lost.add('look');
  return {
    ...part,
    content: content.map((one) => ({
      ...one,
      marks: one.marks?.filter(({ type }) => type !== 'code'),
    })),
  };
}
/** Markdown as it stands in a cell. */
const inCell = (text: string) =>
  text.replace(/(\\*)\|/g, (_, before: string) =>
    before.length % 2 ? `${before}|` : `${before}\\|`
  );

function table(node: JSONContent, work: Work): string {
  const grid: string[][] = [];
  const sides: (string | undefined)[] = [];
  (node.content ?? []).forEach((row, y) => {
    let x = 0;
    const cells = (grid[y] ??= []);
    for (const cell of row.content ?? []) {
      while (cells[x] !== undefined) x++;
      const { colspan = 1, rowspan = 1 } = (cell.attrs ?? {}) as Record<
        string,
        number | undefined
      >;
      const inside = textBlocks(cell);
      const side = inside[0]?.attrs?.textAlign as string | undefined;
      if (y === 0) sides[x] = side ?? undefined;
      const isUsual =
        colspan === 1 &&
        rowspan === 1 &&
        cell.content?.length === 1 &&
        cell.content[0]?.type === 'paragraph' &&
        (cell.type === 'tableHeader') === (y === 0);
      if (!isUsual) work.lost.add('table');
      if ((side ?? undefined) !== sides[x]) work.lost.add('look');
      const text = inCell(
        inside
          .map((one) => line(fitsCell(one, work), work, '<br>'))
          .filter(Boolean)
          .join('<br>')
      ).replace(/\s*\n\s*/g, ' ');
      for (let down = 0; down < Math.min(rowspan, 1_000); down++)
        for (let on = 0; on < Math.min(colspan, 1_000); on++)
          (grid[y + down] ??= [])[x + on] = down || on ? '' : text;
      x += colspan;
    }
  });
  const width = Math.max(1, ...grid.map(({ length }) => length));
  const row = (cells: string[]) =>
    `| ${Array.from({ length: width }, (_, x) => cells[x] ?? '').join(' | ')} |`;
  const under = Array.from({ length: width }, (_, x) =>
    sides[x] === 'center'
      ? ':-:'
      : sides[x] === 'right'
        ? '--:'
        : sides[x] === 'left'
          ? ':--'
          : '---'
  );
  const [head = [], ...others] = grid;
  return [row(head), row(under), ...others.map(row)].join('\n');
}
/** Every piece of text below a part, in its order. */
function textBlocks(node: JSONContent): JSONContent[] {
  if (['paragraph', 'heading', 'detailsSummary'].includes(node.type ?? ''))
    return [node];
  if (node.type === 'codeBlock')
    return (node.content?.[0]?.text ?? '').split('\n').map((text) => ({
      type: 'paragraph',
      ...(text && {
        content: [{ type: 'text', text, marks: [{ type: 'code' }] }],
      }),
    }));
  if (node.type === KEPT_BLOCK)
    return [{ type: 'paragraph', content: [{ ...node, type: KEPT_INLINE }] }];
  return (node.content ?? []).flatMap(textBlocks);
}

function list(node: JSONContent, work: Work, isSecond: boolean): string {
  const start = Number(node.attrs?.start ?? 1);
  return (node.content ?? [])
    .map((item, index) => {
      let sign = isSecond ? '* ' : '- ';
      if (node.type === 'orderedList')
        sign = `${start + index}${isSecond ? ')' : '.'} `;
      const room = ' '.repeat(sign.length);
      if (node.type === 'taskList') {
        const checked = item.attrs?.checked;
        if (checked === 'indeterminate') work.lost.add('half');
        sign += checked === true ? '[x] ' : '[ ] ';
      }
      return `${sign}${indented(blocks(item.content ?? [], work, true), room)}`.trimEnd();
    })
    .join('\n');
}

const LISTS = ['bulletList', 'taskList', 'orderedList'];
function block(node: JSONContent, work: Work, isSecond: boolean): string {
  const { type = '', attrs, content = [] } = node;
  if (type === 'paragraph' || type === 'heading') {
    if (attrs?.textAlign && attrs.textAlign !== 'left') work.lost.add('look');
    if (type === 'paragraph') return line(node, work);
    const text = line(node, work, ' ');
    // At the end of a heading, this sign would belong to the heading.
    return (
      text &&
      `${'#'.repeat(Number(attrs?.level))} ${text.replace(/(?<!\\)#+$/, (signs) => `\\${signs}`)}`
    );
  }
  if (LISTS.includes(type)) return list(node, work, isSecond);
  if (type === 'blockquote')
    return blocks(content, work)
      .split('\n')
      .map((one) => `> ${one}`.trimEnd())
      .join('\n');
  if (type === 'codeBlock') {
    const text = content.map((one) => one.text ?? '').join('');
    const longest = Math.max(
      2,
      ...(text.match(/`+/g) ?? []).map(({ length }) => length)
    );
    const fence = '`'.repeat(longest + 1);
    const language = String(attrs?.language ?? '').replace(/[`\s]/g, '');
    return `${fence}${language}\n${text}\n${fence}`;
  }
  if (type === 'horizontalRule') return '---';
  if (type === 'table') return table(node, work);
  if (type === 'details') work.lost.add('toggle');
  if (type === 'detailsSummary')
    return block(
      attrs?.level
        ? { type: 'heading', attrs: { level: attrs.level }, content }
        : { type: 'paragraph', content },
      work,
      false
    );
  if (type === KEPT_BLOCK) {
    work.lost.add('kept');
    return escaped(work.kept(attrs?.node as JSONContent));
  }
  return blocks(content, work);
}

function blocks(nodes: JSONContent[], work: Work, isItem = false): string {
  let all = '';
  let before: string | undefined;
  let isSecond = false;
  for (const node of nodes) {
    const type = node.type === 'taskList' ? 'bulletList' : (node.type ?? '');
    // Two lists in a row would become one, so the next one has another sign.
    isSecond = type === before && LISTS.includes(type) && !isSecond;
    const text = block(node, work, isSecond);
    if (!text) continue;
    const isClose = isItem && LISTS.includes(type) && before === 'paragraph';
    all += `${all && (isClose ? '\n' : '\n\n')}${text}`;
    before = type;
  }
  return all;
}

/** A text as Markdown, with its title above it, and what of it a file can't hold. */
export function toMarkdown(
  title: string,
  page: JSONContent,
  kept: Work['kept']
): { text: string; lost: Lost[] } {
  const work: Work = { lost: new Set(), kept };
  const all = blocks(
    [
      {
        type: 'heading',
        attrs: { level: 1 },
        content: title.trim() ? [{ type: 'text', text: title.trim() }] : [],
      },
      ...(page.content ?? []),
    ],
    work
  );
  return { text: all && `${all}\n`, lost: [...work.lost] };
}
