import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { en, vi } from '../src/ui/app/texts/forms';
import { changeForm, formsQuery } from '../src/ui/routes/forms/calls';
import { NotDone } from '../src/ui/routes/forms/not-done';
import { refreshOf } from '../src/ui/routes/forms/refresh';

test('a list that was cut off comes back with the signal alone, one request at a time', async () => {
  let isLocked = true;
  let running = 0;
  let asked = 0;
  const tuturuuu = {
    async call() {
      asked++;
      expect(++running).toBe(1);
      await Bun.sleep(3);
      running--;
      return isLocked
        ? { ok: false, why: 'failed' }
        : { ok: true, value: [{ id: 'a', title: 'Mine', changed_at: asked }] };
    },
  };
  Object.assign(globalThis, { window: { tuturuuu } });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: 'always' } },
  });
  const list = new QueryObserver(client, formsQuery);
  const stop = list.subscribe(() => {});
  try {
    const refresh = refreshOf(client);
    // Several signals while the first request is still under way.
    await Promise.all([refresh(), refresh(), refresh()]);
    expect(asked).toBeLessThanOrEqual(3);
    expect(list.getCurrentResult().isError).toBe(true);

    isLocked = false;
    await refresh();
    expect(list.getCurrentResult().isError).toBe(false);
    expect(list.getCurrentResult().data?.[0]?.title).toBe('Mine');

    // A signal during a request is not lost: one more follows.
    const before = asked;
    await Promise.all([refresh(), refresh(), refresh()]);
    expect(asked).toBe(before + 2);

    // Locked again, the old list stays.
    isLocked = true;
    await refresh();
    expect(list.getCurrentResult().data?.[0]?.title).toBe('Mine');
  } finally {
    stop();
    client.clear();
    Reflect.deleteProperty(globalThis, 'window');
  }
});

test('a missing form on save is reported as gone, not as too long or too large', async () => {
  let reply: { ok: false; why: 'not-allowed'; field?: string } = {
    ok: false,
    why: 'not-allowed',
    field: 'id',
  };
  Object.assign(globalThis, {
    window: { tuturuuu: { call: async () => reply } },
  });
  const save = () => changeForm('form-1', 1, { title: 'A', content: '{}' });
  try {
    const gone = await save().catch((error: unknown) => error);
    expect(gone).toBeInstanceOf(NotDone);
    expect((gone as NotDone).why).toBe('gone');
    expect(en['forms.why.gone']).not.toMatch(/too long|too large/i);
    expect(vi['forms.why.gone']).not.toMatch(/quá dài|quá lớn/i);

    reply = { ok: false, why: 'not-allowed', field: 'content' };
    const tooLarge = await save().catch((error: unknown) => error);
    expect(tooLarge).toBeInstanceOf(NotDone);
    expect((tooLarge as NotDone).why).toBe('not-allowed');

    reply = { ok: false, why: 'not-allowed' };
    const plain = await save().catch((error: unknown) => error);
    expect(plain).toBeInstanceOf(NotDone);
    expect((plain as NotDone).why).toBe('not-allowed');
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
