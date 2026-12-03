import type { Editor } from '@tiptap/react';

/** Block types the slash menu can insert, in menu order. */
export const SLASH_COMMANDS = [
  'paragraph',
  'heading-1',
  'heading-2',
  'heading-3',
  'bullet-list',
  'ordered-list',
  'task-list',
  'blockquote',
  'code-block',
  'table',
  'divider',
] as const;
export type SlashCommandId = (typeof SLASH_COMMANDS)[number];

/** English search aliases, so typing "/h1" or "/todo" works in every locale. */
const ALIASES: Record<SlashCommandId, string> = {
  paragraph: 'text paragraph plain',
  'heading-1': 'h1 heading title',
  'heading-2': 'h2 heading subtitle',
  'heading-3': 'h3 heading',
  'bullet-list': 'ul bullet list unordered',
  'ordered-list': 'ol numbered ordered list',
  'task-list': 'todo task checklist checkbox',
  blockquote: 'quote blockquote',
  'code-block': 'code snippet pre',
  table: 'table grid',
  divider: 'hr divider rule line separator',
};

export type SlashQuery = { from: number; to: number; query: string };

/**
 * Reads an open slash command at the caret: "/" at the start of a text block
 * or after a space, followed by up to 24 letters, digits or spaces.
 */
export function readSlashQuery(textBefore: string, caret: number) {
  const match = /(?:^|\s)\/([\p{L}\p{N} ]{0,24})$/u.exec(textBefore);
  if (!match) return null;
  const query = match[1] ?? '';
  if (query.startsWith(' ') || query.endsWith('  ')) return null;
  return { from: caret - query.length - 1, to: caret, query };
}

export function slashQueryAt(editor: Editor): SlashQuery | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const textBefore = $from.parent.textBetween(
    0,
    $from.parentOffset,
    undefined,
    '￼'
  );
  return readSlashQuery(textBefore, selection.from);
}

export function filterSlashCommands(
  query: string,
  label: (id: SlashCommandId) => string
) {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...SLASH_COMMANDS];
  return SLASH_COMMANDS.filter((id) =>
    `${label(id)} ${ALIASES[id]}`.toLocaleLowerCase().includes(needle)
  );
}

export function runSlashCommand(
  editor: Editor,
  id: SlashCommandId,
  range: { from: number; to: number }
) {
  const chain = editor.chain().focus().deleteRange(range);
  switch (id) {
    case 'paragraph':
      return chain.setParagraph().run();
    case 'heading-1':
      return chain.setHeading({ level: 1 }).run();
    case 'heading-2':
      return chain.setHeading({ level: 2 }).run();
    case 'heading-3':
      return chain.setHeading({ level: 3 }).run();
    case 'bullet-list':
      return chain.toggleBulletList().run();
    case 'ordered-list':
      return chain.toggleOrderedList().run();
    case 'task-list':
      return chain.toggleTaskList().run();
    case 'blockquote':
      return chain.toggleBlockquote().run();
    case 'code-block':
      return chain.toggleCodeBlock().run();
    case 'table':
      return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case 'divider':
      return chain.setHorizontalRule().run();
  }
}
