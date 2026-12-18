import type { JSONContent } from '@tiptap/react';

/** The only document fields the public reader sends to the browser. */
export const PUBLIC_DOCUMENT_COLUMNS = 'id, name, content';

export interface PublicDocument {
  id: string;
  name: string | null;
  content: unknown;
}

const paragraphDoc = (text: string): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

/**
 * Editor content of a stored document: Tiptap JSON, as an object or a JSON
 * string, or plain text from older documents.
 */
export function publicDocumentContent(content: unknown): JSONContent | null {
  if (content == null || content === '') return null;
  if (typeof content === 'object') return content as JSONContent;
  const text = String(content);
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === 'object'
      ? (parsed as JSONContent)
      : paragraphDoc(text);
  } catch {
    return paragraphDoc(text);
  }
}
