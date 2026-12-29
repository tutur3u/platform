import { call } from '../this-mac';

/** What a change says: a code when it did not work, and else its value. */
export type Changed<Value> = { code: string } | { code: null; value: Value };
/** Asks the app to change something. It never says that nothing changed unless it knows. */
export async function change<Value>(
  name: string,
  values: object
): Promise<Changed<Value>> {
  // It may have been sent before the reply was lost.
  const answer = await call(name, values, 'unknown');
  if (!answer.ok)
    return { code: answer.why === 'unknown' ? 'unknown' : 'failed' };
  const said = answer.value as { value: Value } | { code: string };
  return 'code' in said ? said : { code: null, value: said.value };
}
