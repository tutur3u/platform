type Thing = Record<string, unknown>;
const isThing = (value: unknown): value is Thing =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === 'string';
const isTime = (value: unknown) => Number.isFinite(value);
const isYesNo = (value: unknown) => typeof value === 'boolean';
const isField = (value: unknown) =>
  isThing(value) && [value.key, value.label, value.type].every(isText);

const isList = (
  value: unknown,
  is: (one: unknown) => boolean,
  length?: number
): value is unknown[] =>
  Array.isArray(value) &&
  (length === undefined || value.length === length) &&
  value.every(is);

/** A dataset with all its records, and what stands beside each of them. */
function isDataset(value: unknown): boolean {
  if (!isThing(value)) return false;
  const { id, name, kind, fields, records } = value;
  if (![id, name, kind].every(isText) || !isList(fields, isField)) return false;
  if (!isList(records, isThing)) return false;
  const { recordIds, createdAt, synthetic } = value;
  return (
    isList(recordIds, isText, records.length) &&
    isList(createdAt, isTime, records.length) &&
    (synthetic === undefined || isList(synthetic, isYesNo, records.length))
  );
}

/**
 * Whether a text is a whole export of this engine. All of it is read, because
 * half of one would otherwise take the place of a good file.
 */
export function isWholeExport(content: string): boolean {
  let all: unknown;
  try {
    all = JSON.parse(content);
  } catch {
    return false;
  }
  if (!isThing(all)) return false;
  const { format, version, exportedAt, collections } = all;
  return (
    format === 'lumen-export' &&
    version === 1 &&
    typeof exportedAt === 'string' &&
    !Number.isNaN(Date.parse(exportedAt)) &&
    isList(collections, isDataset) &&
    // The engine leaves these out when there is none.
    [all.relationships, all.wikilinks, all.facts].every(
      (part) => part === undefined || isList(part, isThing)
    )
  );
}
