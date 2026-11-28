/** Pure Markdown editing commands for the wiki source editor toolbar. */

export const wikiEditorCommands = [
  'h1',
  'h2',
  'h3',
  'bold',
  'italic',
  'code',
  'link',
  'table',
  'task',
  'callout',
  'mermaid',
  'math',
] as const;
export type WikiEditorCommand = (typeof wikiEditorCommands)[number];

export interface WikiEditorSelection {
  value: string;
  start: number;
  end: number;
}

function replaceRange(
  { value, start, end }: WikiEditorSelection,
  text: string,
  selectFrom: number,
  selectTo: number
): WikiEditorSelection {
  return {
    value: value.slice(0, start) + text + value.slice(end),
    start: start + selectFrom,
    end: start + selectTo,
  };
}

function wrap(selection: WikiEditorSelection, before: string, after = before) {
  const selected = selection.value.slice(selection.start, selection.end);
  return replaceRange(
    selection,
    `${before}${selected}${after}`,
    before.length,
    before.length + selected.length
  );
}

/** Prefixes every selected line (headings replace an existing `#` run). */
function prefixLines(selection: WikiEditorSelection, prefix: string) {
  const { value } = selection;
  const lineStart = value.lastIndexOf('\n', selection.start - 1) + 1;
  const nextBreak = value.indexOf('\n', selection.end);
  const lineEnd = nextBreak < 0 ? value.length : nextBreak;
  const heading = prefix.startsWith('#');
  const lines = value
    .slice(lineStart, lineEnd)
    .split('\n')
    .map((line) =>
      heading
        ? `${prefix}${line.replace(/^#{1,6}\s+/, '')}`
        : `${prefix}${line}`
    );
  const text = lines.join('\n');
  return replaceRange(
    { value, start: lineStart, end: lineEnd },
    text,
    text.length,
    text.length
  );
}

/** Inserts a block on its own lines, selecting `select` inside it. */
function insertBlock(
  selection: WikiEditorSelection,
  block: string,
  select?: string
) {
  const before = selection.value.slice(0, selection.start);
  const lead =
    before === '' || before.endsWith('\n\n')
      ? ''
      : before.endsWith('\n')
        ? '\n'
        : '\n\n';
  const text = `${lead}${block}\n`;
  const offset = select ? text.indexOf(select) : text.length;
  return replaceRange(
    selection,
    text,
    offset,
    select ? offset + select.length : offset
  );
}

export function applyWikiEditorCommand(
  selection: WikiEditorSelection,
  command: WikiEditorCommand,
  placeholders: { text: string; url: string; column: string } = {
    text: 'text',
    url: 'https://',
    column: 'Column',
  }
): WikiEditorSelection {
  const selected = selection.value.slice(selection.start, selection.end);
  switch (command) {
    case 'h1':
      return prefixLines(selection, '# ');
    case 'h2':
      return prefixLines(selection, '## ');
    case 'h3':
      return prefixLines(selection, '### ');
    case 'bold':
      return wrap(selection, '**');
    case 'italic':
      return wrap(selection, '_');
    case 'code':
      return selected.includes('\n')
        ? insertBlock(
            selection,
            `\`\`\`\n${selected}\n\`\`\``,
            selected || undefined
          )
        : wrap(selection, '`');
    case 'link': {
      const label = selected || placeholders.text;
      const text = `[${label}](${placeholders.url})`;
      const urlStart = label.length + 3;
      return replaceRange(
        selection,
        text,
        urlStart,
        urlStart + placeholders.url.length
      );
    }
    case 'table':
      return insertBlock(
        selection,
        `| ${placeholders.column} | ${placeholders.column} |\n| --- | --- |\n|  |  |`
      );
    case 'task':
      return prefixLines(selection, '- [ ] ');
    case 'callout':
      return insertBlock(
        selection,
        `> [!NOTE]\n> ${selected || placeholders.text}`,
        selected || placeholders.text
      );
    case 'mermaid':
      return insertBlock(
        selection,
        '```mermaid\nflowchart LR\n  A --> B\n```',
        'A --> B'
      );
    case 'math':
      return insertBlock(
        selection,
        `$$\n${selected || 'E = mc^2'}\n$$`,
        selected || 'E = mc^2'
      );
  }
}

/** Open `[[query` immediately before the caret, if any. */
export function wikiLinkQueryAt(value: string, caret: number) {
  const match = /\[\[([^[\]\n|]{0,80})$/.exec(value.slice(0, caret));
  return match
    ? { query: match[1] ?? '', start: caret - match[0].length }
    : null;
}

/** Replaces `[[query` (from `start` to the caret) with a complete wikilink. */
export function insertWikiLink(
  value: string,
  start: number,
  caret: number,
  link: { path: string; title: string }
): WikiEditorSelection {
  const closing = value.slice(caret).startsWith(']]') ? 2 : 0;
  const text = `[[${link.path}|${link.title.replace(/[[\]|]/g, '')}]]`;
  return {
    value: value.slice(0, start) + text + value.slice(caret + closing),
    start: start + text.length,
    end: start + text.length,
  };
}
