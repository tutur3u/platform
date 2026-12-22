// Viewing a saved key: shown only in a system window after the owner confirms, never in
// an API answer. A fake viewer stands in for the window; no window is ever opened.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { type NativeKeyViewer, noViewer, VIEW_SECONDS, viewKey } from '../src/secrets/key-viewer';
import { labeledKeys } from '../src/secrets/labeled-keys';
import { SecretStore } from '../src/secrets/store';
import { canaryKey, memoryKeychain, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
let app: ReturnType<typeof openApp>;

beforeEach(() => {
  temporary = temporaryHome();
  app = openApp(temporary.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
});
afterEach(() => {
  app.close();
  temporary.cleanup();
});

function fakeViewer(answer: 'show' | 'cancel' | 'unavailable') {
  const calls: { confirm: string[]; shown: { value: string; seconds: number }[] } = { confirm: [], shown: [] };
  const viewer: NativeKeyViewer = {
    supported: true,
    confirm: async (text) => {
      calls.confirm.push(text.message);
      return answer;
    },
    display: (text, seconds) => void calls.shown.push({ value: text.value, seconds }),
  };
  return { viewer, calls };
}

describe('viewing a saved key', () => {
  test('shows the key in the system window only after the owner confirms', async () => {
    const value = canaryKey();
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', value);
    const { viewer, calls } = fakeViewer('show');
    const result = await viewKey(app.secrets, viewer, 'openai', id, 'en');
    expect(result).toEqual({ result: 'shown' });
    expect(JSON.stringify(result)).not.toContain(value);
    expect(calls.confirm[0]).toContain('"Work"');
    expect(calls.shown).toEqual([{ value, seconds: VIEW_SECONDS }]);
  });

  test('a declined confirmation shows nothing', async () => {
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', canaryKey());
    const { viewer, calls } = fakeViewer('cancel');
    expect(await viewKey(app.secrets, viewer, 'openai', id, 'vi')).toEqual({ result: 'declined' });
    expect(calls.shown).toEqual([]);
    expect(calls.confirm[0]).toContain('Hiện khóa');
    const other = await labeledKeys.add(app.secrets, 'anthropic', 'Other', canaryKey());
    expect(await viewKey(app.secrets, viewer, 'anthropic', other.id, 'en')).toEqual({ result: 'declined' });
    expect(calls.confirm).toHaveLength(1);
    expect(calls.shown).toEqual([]);
  });

  test('a window that cannot open (no desktop session) falls back to where the key is kept', async () => {
    const value = canaryKey();
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', value);
    const { viewer, calls } = fakeViewer('unavailable');
    const result = await viewKey(app.secrets, viewer, 'openai', id, 'en');
    expect(result.result).toBe('keychain');
    expect(calls.shown).toEqual([]);
    expect(JSON.stringify(result)).not.toContain(value);
  });

  test('without a system window, the answer names the keychain entry and never holds the key', async () => {
    const value = canaryKey();
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', value);
    const result = await viewKey(app.secrets, noViewer, 'openai', id, 'en');
    expect(result.result).toBe('keychain');
    expect(JSON.stringify(result)).not.toContain(value);
    if (result.result === 'keychain') expect(result.account.startsWith(`${app.secrets.homeId}:openai.${id}:`)).toBe(true);
  });

  test('with the key file and no system window, the answer is the terminal command', async () => {
    await app.secrets.useFile();
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', canaryKey());
    expect(await viewKey(app.secrets, noViewer, 'openai', id, 'en')).toEqual({
      result: 'terminal',
      command: `bun run lumen keys show openai ${id}`,
    });
  });

  test('refuses a key of another provider and a key that is not saved', async () => {
    const { id } = await labeledKeys.add(app.secrets, 'google', 'Lab', canaryKey());
    const { viewer, calls } = fakeViewer('show');
    await expect(viewKey(app.secrets, viewer, 'openai', id, 'en')).rejects.toMatchObject({ code: 'unknown_key' });
    await expect(viewKey(app.secrets, viewer, 'openai', 'default', 'en')).rejects.toMatchObject({ code: 'key_not_set' });
    expect(calls.confirm).toEqual([]);
  });

  test('the API route answers without the key, and tests open no system window', async () => {
    const value = canaryKey();
    const { id } = await labeledKeys.add(app.secrets, 'openai', 'Work', value);
    const route = app.routes.find((item) => item.path === '/api/keys/:provider/slots/:slot/view');
    const result = await route?.handle({ params: { provider: 'openai', slot: id }, query: new URLSearchParams(), body: { language: 'en' } });
    expect((result as { result: string }).result).toBe('keychain');
    expect(JSON.stringify(result)).not.toContain(value);
    const status = await app.routes.find((item) => item.method === 'GET' && item.path === '/api/keys')?.handle({
      params: {},
      query: new URLSearchParams(),
      body: {},
    });
    expect(JSON.stringify(status)).not.toContain(value);
  });

  describe('the keychain is read only after the owner chooses to show the key', () => {
    function counted() {
      const box = memoryKeychain();
      const reads = { count: 0 };
      const keychain = { ...box, get: async (query: { service: string; name: string }) => (reads.count++, box.get(query)) };
      return { reads, keychain };
    }

    for (const answer of ['cancel', 'unavailable'] as const) {
      test(`no keychain read when the answer is ${answer}`, async () => {
        const { reads, keychain } = counted();
        const own = openApp(temporary.home, { keychain, logsPath: ':memory:' });
        try {
          const { id } = await labeledKeys.add(own.secrets, 'openai', 'Work', canaryKey());
          // A store opened afresh, as after a restart, has seen no key yet.
          const fresh = new SecretStore(temporary.home, keychain);
          reads.count = 0;
          const { viewer, calls } = fakeViewer(answer);
          await viewKey(fresh, viewer, 'openai', id, 'en');
          expect(calls.confirm).toHaveLength(1);
          expect(reads.count).toBe(0);
        } finally {
          own.close();
        }
      });
    }

    test('after a refusal, asking again reads nothing, not even whether the key is saved', async () => {
      const { reads, keychain } = counted();
      const own = openApp(temporary.home, { keychain, logsPath: ':memory:' });
      try {
        const { id } = await labeledKeys.add(own.secrets, 'openai', 'Work', canaryKey());
        await viewKey(own.secrets, fakeViewer('cancel').viewer, 'openai', id, 'en');
        reads.count = 0;
        const recorded = own.secrets.savedOnRecord.bind(own.secrets);
        let looked = 0;
        own.secrets.savedOnRecord = (name) => (looked++, recorded(name));
        const { viewer, calls } = fakeViewer('show');
        expect(await viewKey(own.secrets, viewer, 'openai', id, 'en')).toEqual({ result: 'declined' });
        expect(await viewKey(own.secrets, viewer, 'openai', 'missing0', 'en')).toEqual({ result: 'declined' });
        expect(looked).toBe(0);
        expect(reads.count).toBe(0);
        expect(calls.confirm).toEqual([]);
        expect(calls.shown).toEqual([]);
      } finally {
        own.close();
      }
    });

    test('a confirmed view reads the key exactly once', async () => {
      const { reads, keychain } = counted();
      const own = openApp(temporary.home, { keychain, logsPath: ':memory:' });
      try {
        const { id } = await labeledKeys.add(own.secrets, 'openai', 'Work', canaryKey());
        const fresh = new SecretStore(temporary.home, keychain);
        reads.count = 0;
        const { viewer, calls } = fakeViewer('show');
        expect(await viewKey(fresh, viewer, 'openai', id, 'en')).toEqual({ result: 'shown' });
        expect(reads.count).toBe(1);
        expect(calls.shown).toHaveLength(1);
      } finally {
        own.close();
      }
    });
  });
});
