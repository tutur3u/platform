import { createReads, type Read, type ReadHost } from '../engine/reads.ts';
import { exactly, list, only, orNull, whole, words } from '../pages/check.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { type Row, TABLE } from '../pages/table.ts';
import { past, recordAt } from './past.ts';

export type GraphHost = ReadHost;

/** The rows are those of the app's own pages. There the path is made and the fields are named. */
const row = (name: string): Read['row'] => {
  const found = TABLE.get(name);
  if (!found) throw new Error(`There is no row ${name}`);
  return found;
};

const KB = 1_024;
const id = words(80, /^[A-Za-z0-9][A-Za-z0-9-]*$/);
/** A read without values, of which only a small part goes to the page. */
const partOf = (path: string, takes: number, answer: Row['answer']): Row => ({
  samples: true,
  sends: KB,
  takes,
  values: exactly({}),
  request: () => ({ method: 'GET', path }),
  answer,
});
/** Which record is the person. The names they go by stay here. */
const you = partOf(
  '/api/mind/identity',
  64 * KB,
  only({ record: orNull(only({ id })) })
);
/** How many links join two datasets. The rest of the overview stays here. */
const flows = partOf(
  '/api/mind/overview',
  512 * KB,
  only({ flows: list(only({ source: id, target: id, count: whole() }), 60) })
);

/**
 * Everything that the Graph page may ask. Graph only reads. A click on a record
 * starts nothing. A new name needs a security review.
 */
const READS = {
  collections: { row: row('collections'), opens: true },
  map: { row: row('graph'), opens: true },
  edges: { row: row('edges'), opens: true },
  record: { row: row('record') },
  links: { row: row('links') },
  you: { row: you },
  flows: { row: flows },
  past: { row: past },
  recordAt: { row: recordAt },
} as const satisfies Record<string, Read>;

export const createGraphTable = (host: GraphHost): OwnTable =>
  createReads('graph', READS, host);
