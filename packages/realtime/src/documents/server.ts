import { yXmlFragmentToProsemirrorJSON } from 'y-prosemirror';
import * as Y from 'yjs';
export function richTextDocumentContent(update: Uint8Array) {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, update);
    return yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('prosemirror'));
  } finally {
    doc.destroy();
  }
}

export * from './docs-protocol';
export { awarenessRemoval, normalizeAwarenessUpdate } from './awareness';
export { serviceRequestHeaders } from '../core/service-request';
export { prosemirrorJSONToYDoc } from 'y-prosemirror';
export { Y };
export { collaborationColor } from './identity';

export { preservesDocsInput } from './docs-validation';
