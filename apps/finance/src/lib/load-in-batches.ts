/** The database API returns at most this many rows per call. */
const MAX_ROWS = 1000;

type Result<Row, Failure> = { data: Row[] | null; error: Failure | null };

/**
 * Loads rows by id in calls that each stay below the row limit, for sources
 * with at most one row per id. The first failed call fails the whole load.
 */
export async function loadInBatches<Row, Failure>(
  ids: string[],
  load: (batch: string[]) => PromiseLike<Result<Row, Failure>>
): Promise<Result<Row, Failure>> {
  const batches = Array.from(
    { length: Math.ceil(ids.length / MAX_ROWS) },
    (_, index) => ids.slice(index * MAX_ROWS, (index + 1) * MAX_ROWS)
  );
  const results = await Promise.all(batches.map((batch) => load(batch)));
  const failed = results.find((result) => result.error);

  return failed
    ? { data: null, error: failed.error }
    : { data: results.flatMap((result) => result.data ?? []), error: null };
}
