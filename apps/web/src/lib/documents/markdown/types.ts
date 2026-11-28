/**
 * Structural subset of TipTap/ProseMirror JSON. Kept local so the Markdown
 * codec stays free of editor and React runtime imports; it is assignable to
 * and from TipTap's `JSONContent`.
 */
export interface DocMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface DocNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: DocNode[];
  marks?: DocMark[];
  text?: string;
}

/** Largest Markdown file accepted for import (1 MiB). */
export const MAX_MARKDOWN_IMPORT_BYTES = 1024 * 1024;

export const EMPTY_DOC: DocNode = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
};
