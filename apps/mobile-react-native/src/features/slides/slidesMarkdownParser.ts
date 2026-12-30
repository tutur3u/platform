export type MarkdownInlineToken =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'strong'; readonly text: string }
  | { readonly type: 'em'; readonly text: string }
  | { readonly type: 'strongEm'; readonly text: string }
  | { readonly type: 'strike'; readonly text: string }
  | { readonly type: 'code'; readonly text: string }
  | { readonly type: 'link'; readonly label: string; readonly url: string }
  | { readonly type: 'image'; readonly alt: string; readonly src: string };

export type MarkdownBlock =
  | {
      readonly type: 'heading';
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly inlines: readonly MarkdownInlineToken[];
    }
  | {
      readonly type: 'paragraph';
      readonly inlines: readonly MarkdownInlineToken[];
    }
  | {
      readonly type: 'code';
      readonly code: string;
    }
  | {
      readonly type: 'blockquote';
      readonly inlines: readonly MarkdownInlineToken[];
    }
  | {
      readonly type: 'list';
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly (readonly MarkdownInlineToken[])[];
    }
  | {
      readonly type: 'table';
      readonly headers: readonly (readonly MarkdownInlineToken[])[];
      readonly rows: readonly (readonly (readonly MarkdownInlineToken[])[])[];
    }
  | {
      readonly type: 'divider';
    };

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;
const HEADING_LINE = /^ {0,3}(#{1,6})(?:[ \t]+(.*))?$/;
const BLOCKQUOTE_LINE = /^ {0,3}> ?(.*)$/;
const UL_LINE = /^ {0,3}[-*+][ \t]+(.*)$/;
const OL_LINE = /^ {0,3}(\d+)\.[ \t]+(.*)$/;
const DIVIDER_LINE =
  /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){4,})$/;
const TABLE_SEP_LINE =
  /^ {0,3}\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;

function stripTrailingHeadingHashes(raw: string): string {
  return raw.replace(/[ \t]+#+[ \t]*$/, '').trimEnd();
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const withoutOuter = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  return withoutOuter.split('|').map((cell) => cell.trim());
}

function stripOptionalTitle(rawDestination: string): string {
  const trimmed = rawDestination.trim();
  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    return trimmed.slice(1, -1).trim();
  }
  const spaceIdx = trimmed.search(/[ \t]/);
  return spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function findWordBoundaryClosing(
  input: string,
  delimiter: string,
  fromIndex: number
): number {
  let cursor = fromIndex;
  while (cursor < input.length) {
    const idx = input.indexOf(delimiter, cursor);
    if (idx === -1) return -1;
    const before = input[idx - 1];
    const after = input[idx + delimiter.length];
    if (idx > fromIndex && before !== ' ' && !isWordChar(after)) {
      return idx;
    }
    cursor = idx + 1;
  }
  return -1;
}

/**
 * Parses inline Markdown into plain tokens.
 * Raw HTML tags are always kept verbatim as plain `text` tokens and never
 * interpreted as HTML.
 */
export function parseMarkdownInlines(input: string): MarkdownInlineToken[] {
  const tokens: MarkdownInlineToken[] = [];
  let textBuffer = '';
  let i = 0;

  const flushText = () => {
    if (textBuffer.length > 0) {
      tokens.push({ type: 'text', text: textBuffer });
      textBuffer = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Escaped punctuation
    if (ch === '\\' && i + 1 < input.length) {
      const next = input[i + 1];
      if (next && /[\\`*_{}[\]()#+\-.!~|]/.test(next)) {
        textBuffer += next;
        i += 2;
        continue;
      }
    }

    // Inline code span
    if (ch === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) {
        flushText();
        tokens.push({ type: 'code', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Image ![alt](src)
    if (ch === '!' && input[i + 1] === '[') {
      const closeBracket = input.indexOf(']', i + 2);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          flushText();
          const alt = input.slice(i + 2, closeBracket);
          const src = stripOptionalTitle(
            input.slice(closeBracket + 2, closeParen)
          );
          tokens.push({ type: 'image', alt, src });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Link [label](url)
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          flushText();
          const label = input.slice(i + 1, closeBracket);
          const url = stripOptionalTitle(
            input.slice(closeBracket + 2, closeParen)
          );
          tokens.push({ type: 'link', label, url });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + italic ***...***
    if (
      ch === '*' &&
      input[i + 1] === '*' &&
      input[i + 2] === '*' &&
      input[i + 3] !== ' '
    ) {
      const end = input.indexOf('***', i + 3);
      if (end > i + 3 && input[end - 1] !== ' ') {
        flushText();
        tokens.push({ type: 'strongEm', text: input.slice(i + 3, end) });
        i = end + 3;
        continue;
      }
    }

    // Bold + italic ___...___ (word-boundary safe)
    if (
      ch === '_' &&
      input[i + 1] === '_' &&
      input[i + 2] === '_' &&
      !isWordChar(input[i - 1]) &&
      input[i + 3] !== ' '
    ) {
      const end = findWordBoundaryClosing(input, '___', i + 3);
      if (end > i + 3) {
        flushText();
        tokens.push({ type: 'strongEm', text: input.slice(i + 3, end) });
        i = end + 3;
        continue;
      }
    }

    // Bold **...**
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2);
      if (end > i + 2) {
        flushText();
        tokens.push({ type: 'strong', text: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Bold __...__ (word-boundary safe)
    if (
      ch === '_' &&
      input[i + 1] === '_' &&
      !isWordChar(input[i - 1]) &&
      input[i + 2] !== ' '
    ) {
      const end = findWordBoundaryClosing(input, '__', i + 2);
      if (end > i + 2) {
        flushText();
        tokens.push({ type: 'strong', text: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough ~~...~~
    if (ch === '~' && input[i + 1] === '~') {
      const end = input.indexOf('~~', i + 2);
      if (end > i + 2) {
        flushText();
        tokens.push({ type: 'strike', text: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Italic *...*
    if (ch === '*' && input[i + 1] !== ' ' && input[i + 1] !== '*') {
      const end = input.indexOf('*', i + 1);
      if (end > i + 1 && input[end - 1] !== ' ') {
        flushText();
        tokens.push({ type: 'em', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Italic _..._ (word-boundary safe)
    if (
      ch === '_' &&
      !isWordChar(input[i - 1]) &&
      input[i + 1] !== ' ' &&
      input[i + 1] !== '_'
    ) {
      const end = findWordBoundaryClosing(input, '_', i + 1);
      if (end > i + 1) {
        flushText();
        tokens.push({ type: 'em', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    textBuffer += ch;
    i += 1;
  }

  flushText();
  return tokens;
}

function isBlockStart(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? '';
  if (line.trim().length === 0) return true;
  const fence = FENCE_OPEN.exec(line);
  if (fence) {
    const run = fence[1] ?? '';
    const suffix = fence[2] ?? '';
    if (run[0] === '~' || !suffix.includes('`')) return true;
  }
  if (HEADING_LINE.test(line)) return true;
  if (BLOCKQUOTE_LINE.test(line)) return true;
  if (UL_LINE.test(line) || OL_LINE.test(line)) return true;
  if (DIVIDER_LINE.test(line)) return true;
  if (
    line.includes('|') &&
    index + 1 < lines.length &&
    TABLE_SEP_LINE.test(lines[index + 1] ?? '')
  ) {
    return true;
  }
  return false;
}

/**
 * Parses one slide's Markdown into safe native block structures for plain
 * drawn text rendering. Never produces HTML.
 */
export function parseSlideMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.split(/\r\n|\r|\n/);
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim().length === 0) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = FENCE_OPEN.exec(line);
    if (fence) {
      const fenceRun = fence[1] ?? '';
      const suffix = fence[2] ?? '';
      if (fenceRun[0] === '~' || !suffix.includes('`')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length) {
          const candidate = lines[i] ?? '';
          const close = FENCE_OPEN.exec(candidate);
          if (
            close &&
            close[1] &&
            close[1][0] === fenceRun[0] &&
            close[1].length >= fenceRun.length &&
            /^[ \t]*$/.test(close[2] ?? '')
          ) {
            i += 1;
            break;
          }
          codeLines.push(candidate);
          i += 1;
        }
        blocks.push({ type: 'code', code: codeLines.join('\n') });
        continue;
      }
    }

    // Heading
    const heading = HEADING_LINE.exec(line);
    if (heading) {
      const level = Math.min(6, Math.max(1, (heading[1] ?? '#').length)) as
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6;
      const content = stripTrailingHeadingHashes(heading[2] ?? '');
      blocks.push({
        type: 'heading',
        level,
        inlines: parseMarkdownInlines(content),
      });
      i += 1;
      continue;
    }

    // Divider
    if (DIVIDER_LINE.test(line)) {
      blocks.push({ type: 'divider' });
      i += 1;
      continue;
    }

    // Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      TABLE_SEP_LINE.test(lines[i + 1] ?? '')
    ) {
      const headers = splitTableRow(line).map(parseMarkdownInlines);
      i += 2;
      const rows: (readonly (readonly MarkdownInlineToken[])[])[] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? '';
        if (rowLine.trim().length === 0 || !rowLine.includes('|')) break;
        rows.push(splitTableRow(rowLine).map(parseMarkdownInlines));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (BLOCKQUOTE_LINE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = BLOCKQUOTE_LINE.exec(lines[i] ?? '');
        if (!match) break;
        quoteLines.push(match[1] ?? '');
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        inlines: parseMarkdownInlines(quoteLines.join('\n')),
      });
      continue;
    }

    // Unordered list
    if (UL_LINE.test(line)) {
      const items: (readonly MarkdownInlineToken[])[] = [];
      while (i < lines.length) {
        const match = UL_LINE.exec(lines[i] ?? '');
        if (!match) break;
        items.push(parseMarkdownInlines(match[1] ?? ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, start: 1, items });
      continue;
    }

    // Ordered list
    const olFirst = OL_LINE.exec(line);
    if (olFirst) {
      const start = Number.parseInt(olFirst[1] ?? '1', 10) || 1;
      const items: (readonly MarkdownInlineToken[])[] = [];
      while (i < lines.length) {
        const match = OL_LINE.exec(lines[i] ?? '');
        if (!match) break;
        items.push(parseMarkdownInlines(match[2] ?? ''));
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, start, items });
      continue;
    }

    // Paragraph (preserve soft line breaks inside a paragraph)
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i] ?? '');
      i += 1;
    }
    blocks.push({
      type: 'paragraph',
      inlines: parseMarkdownInlines(paraLines.join('\n')),
    });
  }

  return blocks;
}
