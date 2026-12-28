import { type Field, parseRecord, type RecordData } from '../domain/fields';
import { LumenError } from '../errors';

/** Examples sent with one request, and the most of their text. */
const EXAMPLES = { count: 5, bytes: 32 * 1024 } as const;

/** Examples are validated like any record and bounded in number and size. */
export function parseExamples(fields: Field[], input: unknown): RecordData[] | undefined {
  if (input === undefined || input === null) return undefined;
  if (!Array.isArray(input) || input.length > EXAMPLES.count) throw new LumenError('invalid_examples');
  const examples = input.map((item) => parseRecord(fields, item));
  if (Buffer.byteLength(JSON.stringify(examples)) > EXAMPLES.bytes) throw new LumenError('invalid_examples');
  return examples.length ? examples : undefined;
}
