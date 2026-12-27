import { decodeHtmlEntities, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { type Schema, Slice } from '@tiptap/pm/model';
import { isWhole, mayLink } from './clean';

type Marks = NonNullable<JSONContent['marks']>;
/** A piece of the text as the parser gives it. */
interface Token {
  type: string;
  raw: string;
  text?: string;
  tokens?: Token[];
  href?: string;
  depth?: number;
  lang?: string;
  ordered?: boolean;
  start?: number | '';
  items?: Token[];
  task?: boolean;
  checked?: boolean;
  header?: Cell[];
  rows?: Cell[][];
}
interface Cell {
  tokens: Token[];
  align: string | null;
}

/** A longer text is pasted as it is, because reading it would hold up the page. */
export const LONGEST = 200_000;
/**
 * So many quotes or lists in each other are no text of a person, and each level is read once more. The levels stand
 * on one line, or a list line is that far to the right.
 */
const DEEP =
  /^(?:[ \t]*(?:>[ \t]*|(?:[-*+]|\d{1,9}[.)])[ \t]+){20}|[ \t>]{40,}(?:[-*+]|\d{1,9}[.)])[ \t])/m;
/**
 * The parser looks for the other end of each of these signs in all that follows, so its time grows with their number
 * squared. It also searches long runs without a space again and again, for an address. A text with more of either
 * is not read.
 */
export const MOST_SIGNS = 3_000;
export const LONGEST_RUN = 2_000;
/** Looks only where a run begins, so that it is quick itself. */
const RUN = new RegExp(`(?<!\\S)\\S{${LONGEST_RUN + 1}}`);
/**
 * A line of a quote and then a line without its sign. At each such place the parser reads all that is left of the quote
 * once more, and inside itself.
 */
const LAZY = /^[ \t]*>[^\r\n]*(?:\r\n?|\n)(?![ \t]*(?:>|$))/gm;
export const MOST_LAZY = 100;
export const isCrowded = (text: string): boolean =>
  DEEP.test(text) ||
  RUN.test(text) ||
  // A backslash counts too: for each one the parser copies the whole text.
  (text.match(/[*_[`~<\\]/g)?.length ?? 0) > MOST_SIGNS ||
  (text.match(LAZY)?.length ?? 0) > MOST_LAZY;

let lexer: MarkdownManager['instance']['Lexer'] | undefined;
function read(text: string): Token[] {
  lexer ??= new MarkdownManager({ extensions: [] }).instance.Lexer;
  // Options of its own: the shared parser knows what other pages have added to it.
  const parser = new lexer({ gfm: true });
  const inlineTokens = parser.inlineTokens.bind(parser);
  parser.inlineTokens = (source, tokens = []) => {
    // Each <? makes the HTML tokenizer search the remaining text for ?>.
    // After block parsing, a line of words and unclosed instructions alone
    // has no inline markup. Keep it verbatim in one pass.
    if (source.includes('<?') && !/[^\p{L}\p{N} \t<?]|<(?!\?)/u.test(source)) {
      tokens.push({ type: 'text', raw: source, text: source });
      return tokens;
    }
    return inlineTokens(source, tokens);
  };
  return parser.lex(text) as Token[];
}

const walk = (tokens: Token[]): Token[] =>
  tokens.flatMap((token) => [
    token,
    ...walk(token.tokens ?? []),
    ...walk(token.items ?? []),
    ...[...(token.header ?? []), ...(token.rows ?? []).flat()].flatMap((cell) =>
      walk(cell.tokens)
    ),
  ]);

/** A block of code that somebody closed again. Its first and last line say so; a pattern over all of it gets slow. */
function isFenced(raw: string): boolean {
  const lines = raw.trim().split('\n');
  const [fence] = /^(?:`{3,}|~{3,})/.exec(lines[0] ?? '') ?? [];
  const last = lines.at(-1)?.trim() ?? '';
  return (
    fence !== undefined &&
    lines.length > 1 &&
    last.startsWith(fence) &&
    new Set(last).size === 1
  );
}

/** Two stars on each side of words, and not a power or an argument in a piece of code. */
const BOLD =
  /(?:^|[\s([{"'“])\*\*[^\s*](?:.{0,500}?\S)?\*\*(?=$|[\s.,;:!?)\]}"'”])/mu;
export const isAddress = (href: unknown): href is string =>
  isWhole(href) && mayLink(href);

/**
 * Whether somebody meant it as Markdown. One plain sign is enough. Those that notes, code and settings files have as
 * well, such as a dash or `# ` before a line, count only when two kinds of them come together.
 */
function isClear(text: string, tokens: Token[]): boolean {
  const isBold = BOLD.test(text);
  const perhaps = new Set<string>();
  for (const { type, raw, depth, items, task, href } of walk(tokens)) {
    if (type === 'table' || task) return true;
    if (type === 'code' && isFenced(raw)) return true;
    // Without an address it may be code, such as `list[0](value)`.
    if (type === 'link' && raw.startsWith('[') && isAddress(href)) return true;
    if (type === 'strong' && isBold) return true;
    if (type === 'heading' && raw.trimStart().startsWith('#')) {
      if (depth && depth > 1) return true;
      if (/\n\s*\n$/.test(raw)) perhaps.add(type);
    }
    if (type === 'list' && items && items.length > 1) perhaps.add(type);
    if (type === 'blockquote' || type === 'hr') perhaps.add(type);
  }
  return perhaps.size > 1;
}

const MARKS: Record<string, string> = {
  strong: 'bold',
  em: 'italic',
  del: 'strike',
};
/** Words with their line breaks, which stay where they were. */
const said = (text: string, marks: Marks): JSONContent[] =>
  text
    .split('\n')
    .flatMap((line, index) => [
      ...(index ? [{ type: 'hardBreak' }] : []),
      ...(line
        ? [{ type: 'text', text: line, ...(marks.length && { marks }) }]
        : []),
    ]);

function inline(tokens: Token[], marks: Marks = []): JSONContent[] {
  return tokens.flatMap((token): JSONContent[] => {
    const { type, raw, text = '', href } = token;
    const mark = MARKS[type];
    if (mark) {
      const all = marks.some((one) => one.type === mark)
        ? marks
        : [...marks, { type: mark }];
      return inline(token.tokens ?? [], all);
    }
    if (type === 'link' && isAddress(href))
      return inline(token.tokens ?? [], [
        ...marks,
        { type: 'link', attrs: { href } },
      ]);
    if (type === 'codespan') {
      // Code takes no other mark. An address must not get lost for it.
      const link = marks.filter((one) => one.type === 'link');
      return said(text, link.length ? link : [{ type: 'code' }]);
    }
    if (type === 'br' || /^<br\s*\/?>$/i.test(raw))
      return [{ type: 'hardBreak' }];
    if (type === 'escape') return said(text, marks);
    if (type === 'text')
      return token.tokens
        ? inline(token.tokens, marks)
        : said(decodeHtmlEntities(text), marks);
    if (type === 'checkbox') return [];
    // A picture, HTML or an address that may not be opened: the letters that stood there.
    return said(raw, marks);
  });
}

const paragraph = (content: JSONContent[], attrs?: object): JSONContent => ({
  type: 'paragraph',
  ...(attrs && { attrs }),
  content,
});
/** In a list and in a quote something always comes first, also when nothing is written there. */
const within = (tokens: Token[], used: ReadonlySet<string>): JSONContent[] => {
  const all = blocks(tokens, used);
  return all[0]?.type === 'paragraph' ? all : [paragraph([]), ...all];
};

/** Markdown counts a list by itself, so other numbers than its own would change. */
function isCounted({ start, items = [] }: Token): boolean {
  const numbers = items.map(({ raw }) => Number.parseInt(raw.trimStart(), 10));
  return numbers.every(
    (one, index) => one === numbers[0] || one === Number(start) + index
  );
}
function list(token: Token, used: ReadonlySet<string>): JSONContent[] {
  const { ordered, start, items = [] } = token;
  if (ordered && !isCounted(token))
    return [paragraph(said(token.raw.trimEnd(), []))];
  const lists: JSONContent[] = [];
  for (const item of items) {
    const type = item.task
      ? 'taskList'
      : ordered
        ? 'orderedList'
        : 'bulletList';
    if (lists.at(-1)?.type !== type)
      lists.push({
        type,
        ...(type === 'orderedList' && { attrs: { start: Number(start) } }),
        content: [],
      });
    lists.at(-1)?.content?.push({
      type: item.task ? 'taskItem' : 'listItem',
      ...(item.task && { attrs: { checked: item.checked === true } }),
      content: within(item.tokens ?? [], used),
    });
  }
  return lists;
}

function blocks(tokens: Token[], used: ReadonlySet<string>): JSONContent[] {
  return tokens.flatMap((token): JSONContent[] => {
    const { type, raw, text = '', tokens: inside = [] } = token;
    if (type === 'space' || type === 'checkbox') return [];
    if (type === 'def' && used.has(token.href ?? '')) return [];
    if (type === 'heading')
      return [
        {
          type: 'heading',
          attrs: { level: token.depth },
          content: inline(inside),
        },
      ];
    if (type === 'paragraph' || type === 'text')
      return [paragraph(inline(token.tokens ? inside : [token]))];
    if (type === 'list') return list(token, used);
    if (type === 'blockquote')
      return [{ type: 'blockquote', content: within(inside, used) }];
    if (type === 'code')
      return [
        {
          type: 'codeBlock',
          attrs: { language: token.lang || null },
          ...(text && { content: [{ type: 'text', text }] }),
        },
      ];
    if (type === 'hr') return [{ type: 'horizontalRule' }];
    if (type === 'table') {
      const row = (cells: Cell[], kind: string) => ({
        type: 'tableRow',
        content: cells.map(({ tokens: words, align }) => ({
          type: kind,
          content: [
            paragraph(inline(words), align ? { textAlign: align } : undefined),
          ],
        })),
      });
      return [
        {
          type: 'table',
          content: [
            row(token.header ?? [], 'tableHeader'),
            ...(token.rows ?? []).map((cells) => row(cells, 'tableCell')),
          ],
        },
      ];
    }
    // HTML is no form here, only letters.
    return raw.trim() ? [paragraph(said(raw.trimEnd(), []))] : [];
  });
}

/**
 * Whether any other reader finds here what this one does. Others take HTML for a form, load a picture, hide a comment or
 * an address below the text, and follow every link.
 */
export const isSameElsewhere = (text: string): boolean =>
  // With the line break that follows it in a file: "<div" alone is HTML only with that.
  walk(read(`${text}\n`)).every(({ type, raw, tokens, href }) =>
    type === 'link'
      ? isAddress(href)
      : type === 'text' && !tokens
        ? !/<[a-z/!?]/i.test(raw)
        : !['html', 'image', 'def'].includes(type)
  );

/** Markdown as parts of a page, whether it is clear or not. */
export const blocksOf = (text: string) => blocks(read(text), new Set());

/** Markdown as formatted text, with nothing the editor couldn't make itself. Null for a text that isn't clearly Markdown. */
export function fromMarkdown(pasted: string, schema: Schema): Slice | null {
  if (pasted.length > LONGEST || isCrowded(pasted)) return null;
  try {
    const text = pasted.replace(/\r\n?/g, '\n');
    const tokens = read(text);
    if (!isClear(text, tokens)) return null;
    const used = new Set(
      walk(tokens).flatMap(({ type, href }) =>
        type === 'link' && isAddress(href) ? [href] : []
      )
    );
    const page = schema.nodeFromJSON({
      type: 'doc',
      content: blocks(tokens, used),
    });
    page.check();
    return new Slice(page.content, 0, 0);
  } catch {
    return null;
  }
}
