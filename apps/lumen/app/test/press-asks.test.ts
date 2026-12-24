import { afterEach, expect, test } from 'bun:test';
import { ApiError } from '../src/ui/api';
import { press } from '../src/ui/chat-changes-api';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('only Undo asks about a hidden text: Save says why it was refused and sends nothing twice', async () => {
  const paths: string[] = [];
  globalThis.fetch = (async (path: string) => { paths.push(path); return Response.json({ error: 'restore_hidden' }, { status: 409 }); }) as never;
  for (const action of ['apply', 'skip', 'show', 'end', 'keep']) {
    paths.length = 0;
    const said = await press((key: string) => key, action)('/x', {}).then(() => 'saved', (error: unknown) => error instanceof ApiError && error.code);
    expect([action, said, paths]).toEqual([action, 'restore_hidden', ['/x']]);
  }
});
