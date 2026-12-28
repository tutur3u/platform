import type { Field, RecordData } from '../domain/fields';

export const MAX_DIMENSIONS = 4_096;

/** Use schema order and JSON escaping so labels and values cannot change the structure. */
export function embeddingText(collection: string, fields: Field[], data: RecordData) {
  return JSON.stringify([collection, ...fields.map((field) => [field.label, data[field.key] ?? null])]);
}

export function parseVector(value: unknown): Float32Array | undefined {
  if (!Array.isArray(value) || !value.length || value.length > MAX_DIMENSIONS) return undefined;
  if (!value.every((item) => typeof item === 'number' && Number.isFinite(Math.fround(item)))) return undefined;
  const vector = new Float32Array(value);
  return vector.some((item) => item !== 0) ? vector : undefined;
}

export function readVector(blob: Uint8Array): Float32Array | undefined {
  if (!blob.byteLength || blob.byteLength % 4 || blob.byteLength > MAX_DIMENSIONS * 4) return undefined;
  if (blob.byteOffset % 4) return readVector(Uint8Array.from(blob));
  return new Float32Array(blob.buffer, blob.byteOffset, blob.byteLength / 4);
}

export function cosine(a: Float32Array, b: Float32Array): number | undefined {
  if (a.length !== b.length) return undefined;
  let dot = 0;
  let left = 0;
  let right = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    left += x * x;
    right += y * y;
  }
  const score = dot / Math.sqrt(left * right);
  return Number.isFinite(score) ? Math.max(-1, Math.min(1, score)) : undefined;
}
