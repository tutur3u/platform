import { type AnyExtension, type Editor, Extension, type JSONContent } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { MarkdownManager } from '@tiptap/markdown';
import { Plugin } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { StarterKit } from '@tiptap/starter-kit';
import { halfAddress } from '../../components/markdown-addresses';

/** `[[Title]]` stays plain text in the note, so nothing about it can be lost. It is only shown as a link. */
const LINK = /\[\[([^[\]\n|]{1,200})(\|[^[\]\n]{1,200})?\]\]/g;

const Wikilinks = Extension.create({
  name: 'wikilinks',
  markdownTokenName: 'wikilink',
  markdownTokenizer: {
    name: 'wikilink',
    level: 'inline',
    start: '[[',
    tokenize(source) {
      const raw = /^\[\[[^[\]\n|]{1,200}(?:\|[^[\]\n]{1,200})?\]\]/.exec(source)?.[0];
      return raw ? { type: 'wikilink', raw, text: raw } : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: 'text', text: token.raw ?? '' }),
  addProseMirrorPlugins: () => [new Plugin({
    props: {
      decorations(state) {
        const found: Decoration[] = [];
        state.doc.descendants((node, at) => {
          if (!node.isText || node.marks.some((mark) => mark.type.name === 'code')) return;
          for (const match of (node.text ?? '').matchAll(LINK)) {
            const from = at + match.index;
            const to = from + match[0].length;
            const shown = match[2] ? from + 2 + (match[1] ?? '').length + 1 : from + 2;
            found.push(Decoration.inline(from, to, { class: 'lumen-wikilink', 'data-title': (match[1] ?? '').trim() }));
            // The brackets show only while the link itself is being edited.
            const mark = { class: state.selection.from <= to && state.selection.to >= from ? 'lumen-linkmark lumen-linkmark-open' : 'lumen-linkmark' };
            found.push(Decoration.inline(from, shown, mark), Decoration.inline(to - 2, to, mark));
          }
        });
        return DecorationSet.create(state.doc, found);
      },
    },
  })],
});

/** What a note page can hold. Anything else keeps the note in Markdown. */
export const extensions = (): AnyExtension[] => [
  StarterKit.configure({ underline: false, link: {
    openOnClick: false, autolink: true, defaultProtocol: 'https',
    // Such a link leads nowhere on the page. The note keeps it as it was written.
    isAllowedUri: (url, { defaultValidate }) => defaultValidate(url) && !halfAddress(url),
  } }),
  TaskList, TaskItem.configure({ nested: true }), TableKit.configure({ table: { resizable: false } }), Wikilinks,
];

/** Where a press on a link leads. A refused address is drawn as an empty one, and a browser takes that for the page it is on. */
export const leadsTo = (link: Pick<HTMLAnchorElement, 'getAttribute' | 'href'>) => link.getAttribute('href') && /^(https?|mailto):/.test(link.href) ? link.href : undefined;

/** The same text with the choices Markdown leaves open written one way. */
function plain(markdown: string) {
  return markdown.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/^\s*([*_-])(\s*\1){2,}\s*$/, '---')
    .replace(/^(\s*)[*+-](?=\s)/, '$1-').replace(/^(\s*)(\d+)[.)](?=\s)/, '$1$2.')
    .replace(/^(\s*- )\[X\]/, '$1[x]')
    .replace(/^[\s:|-]+$/, (row) => row.includes('|') && row.includes('-') ? '|-|' : row)
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (_, name: string) => ({ nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name] ?? '')
    .replace(/\\([\\`*_{}[\]()#+.!|~>-])/g, '$1').replace(/__/g, '**').replace(/(?<!\w)_|_(?!\w)/g, '*').replace(/\s+/g, '')).filter(Boolean).join('\n');
}

let shared: MarkdownManager | undefined;
const manager = () => shared ??= new MarkdownManager({ extensions: extensions() });

/** Links, and characters that mean nothing to Markdown where they stand. Escaping them would only hide them from search. */
const VERBATIM = /\[\[[^[\]\n|]{1,200}(?:\|[^[\]\n]{1,200})?\]\]|&(?!#?\w+;)|(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}])|<(?=[\s\d=])|(?<=\S\s*)>/gu;

/** The page as Markdown, with links and everyday characters written as they were typed. */
export function toMarkdown(page: JSONContent) {
  if (JSON.stringify(page).includes('\uE000')) return manager().serialize(page);
  const held: string[] = [];
  const hold = (node: JSONContent): JSONContent => {
    if (node.type === 'codeBlock' || node.marks?.some((mark) => mark.type === 'code')) return node;
    if (node.text) return { ...node, text: node.text.replace(VERBATIM, (text) => `\uE000${held.push(text) - 1}\uE001`) };
    return node.content ? { ...node, content: node.content.map(hold) } : node;
  };
  return manager().serialize(hold(page)).replace(/\uE000(\d+)\uE001/g, (_, index: string) => held[Number(index)] ?? '');
}

/** HTML and footnotes outside code. The page has no way to show them. */
const beyondPage = (markdown: string) => /\[\^[^\]\s]+\]|<!--|<\/?(?!https?:|mailto:)[a-z][^>]*>/i.test(markdown.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1/gm, '').replace(/(`+)[^`][\s\S]*?\1/g, ''));

/** Whether the page can show this note and write it back without losing anything. */
export function keeps(markdown: string) {
  if (!markdown.trim()) return true;
  if (beyondPage(markdown)) return false;
  try {
    const once = toMarkdown(manager().parse(markdown));
    return plain(once) === plain(markdown) && toMarkdown(manager().parse(once)) === once;
  } catch {
    return false;
  }
}

/** The `[[partial` being typed just before the caret, if any. */
export function openLink(editor: Editor) {
  const { $from, empty } = editor.state.selection;
  if (!empty || !$from.parent.isTextblock || editor.isActive('code') || editor.isActive('codeBlock')) return null;
  const match = /\[\[([^[\]\n|]{0,60})$/.exec($from.parent.textBetween(0, $from.parentOffset, undefined, ' '));
  return match ? { text: match[1] ?? '', from: $from.pos - match[0].length, to: $from.pos } : null;
}

/** The `/partial` typed as the only text of a line of its own, if any. */
export function openSlash(editor: Editor) {
  const { $from, empty } = editor.state.selection;
  if (!empty || $from.depth !== 1 || $from.parent.type.name !== 'paragraph' || $from.parentOffset !== $from.parent.content.size) return null;
  const match = /^\/([^/\n]{0,30})$/.exec($from.parent.textBetween(0, $from.parentOffset, undefined, ' '));
  return match ? { text: match[1] ?? '', from: $from.start(), to: $from.pos } : null;
}
