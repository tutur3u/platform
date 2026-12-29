import type { RpcError } from './staff-parent-portal';
import { fail } from './staff-parent-portal';

// Each family is one transaction, so a few at a time keep the pool free.
const CONCURRENCY = 5;

/** Runs a few at a time and keeps the order of `values`. */
export async function eachOf<T, R>(values: T[], run: (value: T) => Promise<R>) {
  const results: R[] = new Array(values.length);
  let next = 0;
  const worker = async () => {
    while (next < values.length) {
      const index = next;
      next += 1;
      results[index] = await run(values[index] as T);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, values.length) }, worker)
  );
  return results;
}

/** The refusal a single family's request would answer with. */
export async function refusal(error: RpcError) {
  const body: { error: string } = await fail(error).json();
  return body.error;
}
