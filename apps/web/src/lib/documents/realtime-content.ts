import { isDeepStrictEqual } from 'node:util';
import {
  DOCS_SNAPSHOT_BYTES,
  prosemirrorJSONToYDoc,
  preservesDocsInput,
  richTextDocumentContent,
  Y,
} from '@tuturuuu/realtime/documents/server';
import {
  getRichTextSchema,
  validateRichTextContent,
} from '@tuturuuu/ui/text-editor/schema';

const schema = getRichTextSchema();

export function seedDocsContent(content: unknown) {
  const parsed =
    typeof content === 'string' && content ? JSON.parse(content) : content;
  const source =
    parsed == null ||
    parsed === '' ||
    (typeof parsed === 'object' &&
      'type' in parsed &&
      parsed.type === 'doc' &&
      Object.keys(parsed).every((key) => key === 'type' || key === 'content') &&
      (!('content' in parsed) ||
        (Array.isArray(parsed.content) && !parsed.content.length)))
      ? { type: 'doc', content: [{ type: 'paragraph' }] }
      : parsed;
  const canonical = validateDocsContent(source);
  const doc = prosemirrorJSONToYDoc(schema, canonical, 'prosemirror');
  try {
    const update = new Uint8Array(Y.encodeStateAsUpdate(doc));
    if (
      update.length > DOCS_SNAPSHOT_BYTES ||
      !isDeepStrictEqual(projectDocsContent(update), canonical)
    )
      throw new Error('Docs content cannot round-trip');
    return update;
  } finally {
    doc.destroy();
  }
}

export function projectDocsContent(bytes: Uint8Array) {
  return validateDocsContent(richTextDocumentContent(bytes));
}

function validateDocsContent(content: unknown) {
  const canonical = validateRichTextContent(content);
  if (!preservesDocsInput(content, canonical))
    throw new Error('Unsupported Docs attributes');
  return canonical;
}
