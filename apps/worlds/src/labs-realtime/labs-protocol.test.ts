import { expect, it } from 'vitest';
import {
  MAX_CRDT_UPDATE_BYTES,
  MAX_LABS_FRAME_BYTES,
  readLabsFrame,
} from './labs-protocol.ts';

const hello = '{"type":"sync.hello"}';

it.each([
  new ArrayBuffer(8),
  '{',
  'null',
  '[]',
  '1',
  '{}',
  '{"type":"unsupported"}',
  '{"type":"sync.update","update":""}',
  '{"type":"sync.update","update":"YQ"}',
  '{"type":"sync.update","update":"YQ== "}',
  '{"type":"sync.update","update":"YR=="}',
  '{"type":"sync.update","update":5}',
  '{"type":"awareness.update","awareness":{"cursor":{"x":1e309,"y":0,"z":0}}}',
  '{"type":"awareness.update","awareness":{"cursor":{"x":0,"y":null,"z":0}}}',
  '{"type":"awareness.update","awareness":{"cursor":{"x":0,"y":0}}}',
  '{"type":"selection","selection":{"id":"path/segment","kind":"object"}}',
])('rejects malformed or noncanonical frame %#', (frame) => {
  expect(readLabsFrame(frame)).toEqual({ kind: 'invalid' });
});

it('enforces exact UTF-8 presence and outer frame limits', () => {
  const pad = (length: number) => hello + ' '.repeat(length - hello.length);
  expect(readLabsFrame(pad(2048)).kind).toBe('message');
  expect(readLabsFrame(pad(2049))).toEqual({ kind: 'too-large' });
  expect(readLabsFrame(pad(MAX_LABS_FRAME_BYTES + 1))).toEqual({
    kind: 'too-large',
  });
  expect(
    readLabsFrame(
      JSON.stringify({ type: 'sync.hello', padding: 'é'.repeat(1024) })
    )
  ).toEqual({ kind: 'too-large' });
  expect(
    readLabsFrame(
      JSON.stringify({
        type: 'sync.hello',
        padding: 'é'.repeat(MAX_LABS_FRAME_BYTES / 2),
      })
    )
  ).toEqual({ kind: 'too-large' });
});

it('bounds decoded update size independently of JSON length', () => {
  const frame = (size: number) =>
    JSON.stringify({ type: 'sync.update', update: btoa('a'.repeat(size)) });
  const parsed = readLabsFrame(frame(MAX_CRDT_UPDATE_BYTES));
  expect(parsed.kind).toBe('message');
  if (parsed.kind === 'message' && parsed.frame.type === 'sync.update') {
    expect(parsed.frame.bytes).toHaveLength(MAX_CRDT_UPDATE_BYTES);
    expect(parsed.frame.bytes.at(-1)).toBe(97);
  }
  expect(readLabsFrame(frame(MAX_CRDT_UPDATE_BYTES + 1))).toEqual({
    kind: 'too-large',
  });
});

it('retains signed cursor coordinates and projects only canonical presence fields', () => {
  expect(
    readLabsFrame(
      JSON.stringify({
        type: 'awareness.update',
        awareness: { cursor: { x: -2, y: 0, z: 3, other: 'ignored' } },
        participant: { role: 'admin' },
      })
    )
  ).toEqual({
    kind: 'message',
    frame: { type: 'awareness.update', cursor: { x: -2, y: 0, z: 3 } },
  });
  for (const frame of [
    { type: 'awareness.update', awareness: { cursor: null } },
    { type: 'selection', selection: null },
  ]) {
    expect(readLabsFrame(JSON.stringify(frame)).kind).toBe('message');
  }
  const selection = (length: number) =>
    JSON.stringify({
      type: 'selection',
      selection: { id: 'a'.repeat(length), kind: 'object', extra: true },
    });
  expect(readLabsFrame(selection(128))).toEqual({
    kind: 'message',
    frame: {
      type: 'selection',
      selection: { id: 'a'.repeat(128), kind: 'object' },
    },
  });
  expect(readLabsFrame(selection(129))).toEqual({ kind: 'invalid' });
});
