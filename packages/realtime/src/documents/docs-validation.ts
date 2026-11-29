import { isDeepStrictEqual } from 'node:util';

export function preservesDocsInput(input: unknown, output: unknown): boolean {
  if (isDeepStrictEqual(input, output)) return true;
  if (Array.isArray(input)) {
    if (input.length === 0 && output === undefined) return true;
    return (
      Array.isArray(output) &&
      input.length === output.length &&
      input.every((part, index) => preservesDocsInput(part, output[index]))
    );
  }
  if (
    input &&
    typeof input === 'object' &&
    output === undefined &&
    Object.keys(input).length === 0
  )
    return true;
  if (
    !input ||
    !output ||
    typeof input !== 'object' ||
    typeof output !== 'object'
  )
    return false;
  const fields = output as Record<string, unknown>;
  return Object.entries(input).every(([key, value]) =>
    preservesDocsInput(value, fields[key])
  );
}
