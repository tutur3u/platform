import { preservesDocsInput } from '@tuturuuu/realtime/documents/server';
import { Schema } from 'prosemirror-model';
import schemaSpec from './docs-schema.json';
import {
  DOCS_SNAPSHOT_BYTES,
  richTextDocumentContent,
  Y,
} from '@tuturuuu/realtime/documents/server';

const schema = new Schema(schemaSpec);

export function mergeSnapshot(snapshot: Uint8Array, update: Uint8Array) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, snapshot);
    Y.applyUpdate(doc, update);
    if ([...doc.share.keys()].some((key) => key !== 'prosemirror'))
      throw new Error('Unexpected Docs root');
    const next = Y.encodeStateAsUpdate(doc);
    if (next.length > DOCS_SNAPSHOT_BYTES) throw new Error('Snapshot limit');
    const content = richTextDocumentContent(next);
    const node = schema.nodeFromJSON(content);
    node.check();
    if (node.type !== schema.topNodeType) throw new Error('Invalid Docs root');
    if (!preservesDocsInput(content, node.toJSON()))
      throw new Error('Invalid Docs attributes');
    return new Uint8Array(next);
  } finally {
    doc.destroy();
  }
}

export function snapshotResponse(
  snapshot: Uint8Array<ArrayBuffer>,
  cursor: number,
  published: number
) {
  return new Response(snapshot, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/octet-stream',
      'x-docs-cursor': String(cursor),
      'x-docs-published': String(published),
    },
  });
}
