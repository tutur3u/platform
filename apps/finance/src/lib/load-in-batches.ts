/** The database API returns at most this many rows per call. */
const MAX_ROWS = 1000;

type Result<Row, Failure> = { data: Row[] | null; error: Failure | null };

/**
 * Loads rows by id in calls that each stay below the row limit, for sources
 * with at most one row per id. The first failed call fails the whole load.
 * Use a smaller size when the ids are sent in the address.
 */
export async function loadInBatches<Row, Failure>(
  ids: string[],
  load: (batch: string[]) => PromiseLike<Result<Row, Failure>>,
  size = MAX_ROWS
): Promise<Result<Row, Failure>> {
  const batches = Array.from(
    { length: Math.ceil(ids.length / size) },
    (_, index) => ids.slice(index * size, (index + 1) * size)
  );
  const results = await Promise.all(batches.map((batch) => load(batch)));
  const failed = results.find((result) => result.error);

  return failed
    ? { data: null, error: failed.error }
    : { data: results.flatMap((result) => result.data ?? []), error: null };
}
