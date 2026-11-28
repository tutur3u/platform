import { isRecord } from '../multiplayer/admission.ts';

export const MAX_CRDT_UPDATE_BYTES = 65_536;
export const MAX_LABS_FRAME_BYTES =
  Math.ceil(MAX_CRDT_UPDATE_BYTES / 3) * 4 + 128;
export const MAX_LABS_SNAPSHOT_BASE64 = 1_398_104;
const MAX_PRESENCE_FRAME_BYTES = 2048;
const encoder = new TextEncoder();

type Point = { x: number; y: number; z: number };
type Selection = { id: string; kind: string } | null;

export type LabsClientFrame =
  | { type: 'sync.hello' }
  | { type: 'sync.update'; update: string; bytes: Uint8Array }
  | { type: 'presence.join' }
  | { type: 'awareness.update'; cursor: Point | null }
  | { type: 'selection'; selection: Selection };

type ParsedFrame =
  | { kind: 'message'; frame: LabsClientFrame }
  | { kind: 'invalid' | 'too-large' };

function boundedIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

export function readLabsFrame(raw: string | ArrayBuffer): ParsedFrame {
  if (typeof raw !== 'string') return { kind: 'invalid' };
  if (raw.length > MAX_LABS_FRAME_BYTES) return { kind: 'too-large' };
  const size = encoder.encode(raw).byteLength;
  if (size > MAX_LABS_FRAME_BYTES) return { kind: 'too-large' };
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return { kind: 'invalid' };
    if (value.type === 'sync.update') {
      if (typeof value.update !== 'string' || !value.update.length)
        return { kind: 'invalid' };
      const binary = atob(value.update);
      if (binary.length > MAX_CRDT_UPDATE_BYTES) return { kind: 'too-large' };
      if (btoa(binary) !== value.update) return { kind: 'invalid' };
      return {
        kind: 'message',
        frame: {
          type: value.type,
          update: value.update,
          bytes: Uint8Array.from(binary, (character) =>
            character.charCodeAt(0)
          ),
        },
      };
    }
    if (size > MAX_PRESENCE_FRAME_BYTES) return { kind: 'too-large' };
    if (value.type === 'sync.hello' || value.type === 'presence.join') {
      return { kind: 'message', frame: { type: value.type } };
    }
    if (value.type === 'awareness.update' && isRecord(value.awareness)) {
      const { cursor } = value.awareness;
      if (cursor === null)
        return { kind: 'message', frame: { type: value.type, cursor } };
      if (isRecord(cursor)) {
        const { x, y, z } = cursor;
        if (
          typeof x === 'number' &&
          Number.isFinite(x) &&
          typeof y === 'number' &&
          Number.isFinite(y) &&
          typeof z === 'number' &&
          Number.isFinite(z)
        ) {
          return {
            kind: 'message',
            frame: { type: value.type, cursor: { x, y, z } },
          };
        }
      }
    }
    if (value.type === 'selection') {
      const { selection } = value;
      if (selection === null)
        return { kind: 'message', frame: { type: value.type, selection } };
      if (
        isRecord(selection) &&
        boundedIdentifier(selection.id) &&
        boundedIdentifier(selection.kind)
      ) {
        return {
          kind: 'message',
          frame: {
            type: value.type,
            selection: { id: selection.id, kind: selection.kind },
          },
        };
      }
    }
    return { kind: 'invalid' };
  } catch {
    return { kind: 'invalid' };
  }
}
