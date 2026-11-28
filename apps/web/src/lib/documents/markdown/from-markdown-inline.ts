import type { Definition, PhrasingContent } from 'mdast';
import sanitizeHtml from 'sanitize-html';
import type { DocMark, DocNode } from './types';
import { safeDocumentUrl } from './url';

export type Definitions = Map<string, Definition>;

export interface InlineContext {
  definitions: Definitions;
  /** Collects images found in paragraphs so they become block images. */
  images?: DocNode[];
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
};

/**
 * Reduces raw HTML to its visible text. Executable and embedded elements
 * (script, style, iframe, object, ...) are dropped with their contents and
 * every tag and attribute is removed, so no markup reaches the document.
 */
export function rawHtmlToText(html: string): string {
  const text = sanitizeHtml(html, {
    allowedTags: [],
    allowedAttributes: {},
    nonTextTags: [
      'script',
      'style',
      'textarea',
      'option',
      'noscript',
      'iframe',
      'object',
      'embed',
      'template',
      'svg',
      'math',
    ],
  });
  return text.replace(
    /&(?:amp|lt|gt|quot|#39|#x27);/g,
    (entity) => HTML_ENTITIES[entity] ?? entity
  );
}

export function textNode(text: string, marks: DocMark[]): DocNode | null {
  if (!text) return null;
  return marks.length > 0
    ? { type: 'text', text, marks: [...marks] }
    : { type: 'text', text };
}

function withMark(marks: DocMark[], mark: DocMark): DocMark[] {
  return marks.some((existing) => existing.type === mark.type)
    ? marks
    : [...marks, mark];
}

function linkMark(url: string, title?: string | null): DocMark | null {
  const href = safeDocumentUrl(url, 'link');
  if (!href) return null;
  return { type: 'link', attrs: title ? { href, title } : { href } };
}

function imageNode(
  url: string,
  alt: string | null | undefined,
  title: string | null | undefined
): DocNode | null {
  const src = safeDocumentUrl(url, 'image');
  if (!src) return null;
  return {
    type: 'imageResize',
    attrs: { src, alt: alt ?? null, title: title ?? null },
  };
}

function lookup(definitions: Definitions, identifier: string) {
  return definitions.get(identifier.toLowerCase());
}

function phrasingToNodes(
  node: PhrasingContent,
  marks: DocMark[],
  context: InlineContext
): DocNode[] {
  const children = (items: PhrasingContent[], nextMarks: DocMark[]) =>
    items.flatMap((child) => phrasingToNodes(child, nextMarks, context));

  switch (node.type) {
    case 'text': {
      const text = textNode(node.value, marks);
      return text ? [text] : [];
    }
    case 'emphasis':
      return children(node.children, withMark(marks, { type: 'italic' }));
    case 'strong':
      return children(node.children, withMark(marks, { type: 'bold' }));
    case 'delete':
      return children(node.children, withMark(marks, { type: 'strike' }));
    case 'inlineCode': {
      // The editor's code mark excludes every other mark.
      const text = textNode(node.value, [{ type: 'code' }]);
      return text ? [text] : [];
    }
    case 'break':
      return [{ type: 'hardBreak' }];
    case 'link': {
      const mark = linkMark(node.url, node.title);
      return children(node.children, mark ? withMark(marks, mark) : marks);
    }
    case 'linkReference': {
      const definition = lookup(context.definitions, node.identifier);
      const mark = definition
        ? linkMark(definition.url, definition.title)
        : null;
      return children(node.children, mark ? withMark(marks, mark) : marks);
    }
    case 'image':
    case 'imageReference': {
      const definition =
        node.type === 'imageReference'
          ? lookup(context.definitions, node.identifier)
          : null;
      const url = node.type === 'image' ? node.url : definition?.url;
      const title = node.type === 'image' ? node.title : definition?.title;
      const image = url ? imageNode(url, node.alt, title) : null;
      if (image && context.images) {
        context.images.push(image);
        return [];
      }
      const alt = textNode(node.alt ?? '', marks);
      return alt ? [alt] : [];
    }
    case 'html': {
      if (/^<br\s*\/?>$/i.test(node.value.trim()))
        return [{ type: 'hardBreak' }];
      const text = textNode(rawHtmlToText(node.value), marks);
      return text ? [text] : [];
    }
    case 'footnoteReference': {
      const text = textNode(`[^${node.label ?? node.identifier}]`, marks);
      return text ? [text] : [];
    }
    default:
      return [];
  }
}

/** Converts mdast phrasing content to TipTap inline nodes. */
export function inlineToNodes(
  nodes: PhrasingContent[],
  context: InlineContext
): DocNode[] {
  return nodes.flatMap((node) => phrasingToNodes(node, [], context));
}
