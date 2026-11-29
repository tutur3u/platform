import { Y } from '@tuturuuu/realtime/documents/server';
import { expect, it } from 'vitest';
import { mergeSnapshot } from './snapshot';

it('applies the merged snapshot limit even when every individual update is small', () => {
  const doc = new Y.Doc();
  try {
    const paragraph = new Y.XmlElement('paragraph');
    const text = new Y.XmlText();
    paragraph.insert(0, [text]);
    doc.getXmlFragment('prosemirror').insert(0, [paragraph]);

    const snapshotLimit = 512 * 1024;
    text.insert(0, 'x'.repeat(snapshotLimit - 128));
    const initial = Y.encodeStateAsUpdate(doc);
    const vector = Y.encodeStateVector(doc);
    text.insert(text.length, 'y');
    const accepted = Y.encodeStateAsUpdate(doc, vector);
    expect(accepted.byteLength).toBeLessThan(64 * 1024);
    const merged = mergeSnapshot(initial, accepted);
    expect(merged).toEqual(Y.encodeStateAsUpdate(doc));
    expect(merged.byteLength).toBeLessThan(snapshotLimit);

    const updatedVector = Y.encodeStateVector(doc);
    text.insert(text.length, 'z'.repeat(256));
    const rejected = Y.encodeStateAsUpdate(doc, updatedVector);
    expect(rejected.byteLength).toBeLessThan(64 * 1024);
    expect(() => mergeSnapshot(merged, rejected)).toThrow('Snapshot limit');
  } finally {
    doc.destroy();
  }
});
