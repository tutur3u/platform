import type { List, Root, RootContent, TableRow } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import {
  type Definitions,
  type InlineContext,
  inlineToNodes,
  rawHtmlToText,
  textNode,
} from './from-markdown-inline';
import type { DocNode } from './types';

function paragraph(content: DocNode[]): DocNode {
  return content.length > 0
    ? { type: 'paragraph', content }
    : { type: 'paragraph' };
}

function textParagraphs(text: string): DocNode[] {
  return text
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map((chunk) => paragraph([textNode(chunk, [])!]));
}

/** Ensures a list item starts with the paragraph the editor schema requires. */
function itemContent(blocks: DocNode[]): DocNode[] {
  return blocks[0]?.type === 'paragraph' ? blocks : [paragraph([]), ...blocks];
}

function listToNode(list: List, definitions: Definitions): DocNode {
  const isTaskList = list.children.some(
    (item) => typeof item.checked === 'boolean'
  );
  const items = list.children.map((item) => {
    const content = itemContent(blocksToNodes(item.children, definitions));
    return isTaskList
      ? { type: 'taskItem', attrs: { checked: item.checked === true }, content }
      : { type: 'listItem', content };
  });

  if (isTaskList) return { type: 'taskList', content: items };
  if (list.ordered) {
    const start = list.start ?? 1;
    return {
      type: 'orderedList',
      ...(start !== 1 ? { attrs: { start } } : {}),
      content: items,
    };
  }
  return { type: 'bulletList', content: items };
}

function rowToNode(
  row: TableRow,
  header: boolean,
  definitions: Definitions
): DocNode {
  return {
    type: 'tableRow',
    content: row.children.map((cell) => ({
      type: header ? 'tableHeader' : 'tableCell',
      content: [paragraph(inlineToNodes(cell.children, { definitions }))],
    })),
  };
}

function blockToNodes(node: RootContent, definitions: Definitions): DocNode[] {
  switch (node.type) {
    case 'paragraph': {
      // Images are block nodes in the editor, so lift them out of the text.
      const context: InlineContext = { definitions, images: [] };
      const inline = inlineToNodes(node.children, context);
      const hasText = inline.some(
        (child) => child.type !== 'hardBreak' && (child.text ?? '').trim()
      );
      return [...(hasText ? [paragraph(inline)] : []), ...context.images!];
    }
    case 'heading':
      return [
        {
          type: 'heading',
          attrs: { level: node.depth },
          content: inlineToNodes(node.children, { definitions }),
        },
      ];
    case 'thematicBreak':
      return [{ type: 'horizontalRule' }];
    case 'blockquote': {
      const content = blocksToNodes(node.children, definitions);
      return [
        {
          type: 'blockquote',
          content: content.length ? content : [paragraph([])],
        },
      ];
    }
    case 'list':
      return [listToNode(node, definitions)];
    case 'code': {
      const language =
        node.lang?.replace(/[^\w#+.-]/g, '').slice(0, 40) || null;
      return [
        {
          type: 'codeBlock',
          attrs: { language },
          ...(node.value
            ? { content: [{ type: 'text', text: node.value }] }
            : {}),
        },
      ];
    }
    case 'table': {
      const [head, ...body] = node.children;
      if (!head) return [];
      return [
        {
          type: 'table',
          content: [
            rowToNode(head, true, definitions),
            ...body.map((row) => rowToNode(row, false, definitions)),
          ],
        },
      ];
    }
    case 'html':
      return textParagraphs(rawHtmlToText(node.value));
    case 'footnoteDefinition': {
      const blocks = blocksToNodes(node.children, definitions);
      const label = textNode(`[^${node.label ?? node.identifier}]: `, []);
      const [first, ...rest] = blocks;
      if (first?.type === 'paragraph' && label) {
        return [paragraph([label, ...(first.content ?? [])]), ...rest];
      }
      return blocks;
    }
    default:
      return [];
  }
}

function blocksToNodes(
  nodes: RootContent[],
  definitions: Definitions
): DocNode[] {
  return nodes.flatMap((node) => blockToNodes(node, definitions));
}

function collectDefinitions(root: Root): Definitions {
  const definitions: Definitions = new Map();
  const visit = (node: { type: string; children?: unknown[] }) => {
    if (node.type === 'definition') {
      const definition = node as unknown as Extract<
        RootContent,
        { type: 'definition' }
      >;
      const key = definition.identifier.toLowerCase();
      if (!definitions.has(key)) definitions.set(key, definition);
    }
    for (const child of node.children ?? []) {
      visit(child as { type: string; children?: unknown[] });
    }
  };
  visit(root);
  return definitions;
}

/**
 * Parses GitHub Flavored Markdown into TipTap JSON for workspace documents.
 * The result never contains HTML: raw HTML is reduced to visible text and
 * links or images with unsafe URLs keep only their text.
 */
export function markdownToDocument(markdown: string): DocNode {
  const root = fromMarkdown(markdown.replace(/\r\n?/g, '\n'), {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  const content = blocksToNodes(root.children, collectDefinitions(root));
  return {
    type: 'doc',
    content: content.length > 0 ? content : [paragraph([])],
  };
}

/** Text of the first level-one heading, used to name an imported document. */
export function markdownTitle(doc: DocNode): string | null {
  const heading = doc.content?.find(
    (node) => node.type === 'heading' && node.attrs?.level === 1
  );
  const text = (heading?.content ?? [])
    .map((node) => node.text ?? '')
    .join('')
    .trim();
  return text ? text.slice(0, 200) : null;
}
