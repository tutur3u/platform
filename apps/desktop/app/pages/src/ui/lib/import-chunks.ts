/** Records one request may add, and the bytes of rows and sources it may carry. */
export const CHUNK = { records: 1_000, bytes: 900_000 } as const;

/**
 * Cuts rows into requests by their number and their size, in order, so that long texts or sources never make one too
 * large. A row that is too large alone still gets a request of its own.
 */
export function importChunks<T>(rows: readonly T[], most: { records: number; bytes: number } = CHUNK): T[][] {
  const encoder = new TextEncoder();
  const chunks: T[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = encoder.encode(JSON.stringify(row)).length;
    const last = chunks.at(-1);
    if (last && last.length < most.records && bytes + size <= most.bytes) {
      last.push(row);
      bytes += size;
    } else {
      chunks.push([row]);
      bytes = size;
    }
  }
  return chunks;
}
