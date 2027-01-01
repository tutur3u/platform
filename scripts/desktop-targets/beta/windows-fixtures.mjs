import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const localCase = 'a local model for Chat moves no work of its own';

// This adaptation is for the pinned, contract-adjusted test only.
function models(source) {
  assert.equal(
    createHash('sha256').update(source).digest('hex'),
    'd642b93036de2d2a48a5142cdfd44642334bcf5640b314d883c4278d6ec61daa'
  );
  return (
    `import { AI_KEYS_HERE } from '../src/main/key-window/key-apps.ts';
import { audit } from './windows-observe.mjs';
` +
    source
      .replace('a cloud model for Chat moves no work of its own', localCase)
      .replace(
        'const engine = await',
        'const folder = aFolder(t); audit(folder, INVENTED); const engine = await'
      )
      .replace('folder: aFolder(t),', 'folder,')
      .replace(
        /    \/\/ This engine may not touch[\s\S]*?    const chat =/u,
        `
    const changeStore = await send('PUT', '/api/key-store', { store: 'file' });
    assert.equal(changeStore.status, 500);
    assert.ok((await changeStore.json()).error === 'insecure_key_file');
    console.log('proof refusal 500 insecure_key_file');
    const save = await send('POST', '/api/keys/openai/slots', {
      label: 'Made up', value: INVENTED,
    });
    assert.equal(save.status, 503);
    assert.ok((await save.json()).error === 'keychain_off');
    console.log('proof refusal 503 keychain_off');
    const local = await aModel(t);
    await ask('PUT', '/api/local-providers/ollama', { baseURL: local.address });
    const chat =`
      )
      .replace(
        '    const state = await read();',
        `
    let state = await read();
    assert.ok(await until(async () => {
      state = await read();
      return state.models.some((m: any) => m.provider === 'ollama' && m.model === 'small:latest');
    }));`
      )
      .replace('hasKeys: true', 'hasKeys: AI_KEYS_HERE')
      .replace(
        /    \/\/ The engine says[\s\S]*?    const other =/u,
        `
    assert.equal(state.keys, 'never');
    assert.equal(state.isPaused, isPaused);
    assert.ok(!JSON.stringify(state).includes(INVENTED));
    const chosen = { provider: 'ollama', model: 'small:latest' };
    assert.ok(state.models.some((m: any) => m.provider === chosen.provider && m.model === chosen.model));
    const other =`
      )
      .replace(
        'const other = { provider: chosen.provider,',
        "const other = { provider: 'openai',"
      )
      .replace(
        'another model of the same service',
        'another model of a cloud service'
      )
      .replace("set('openai', other.model)", 'set(other.provider, other.model)')
      .replace(
        '    const cases = [',
        `
    await t.test('another model of the same local service', async () => {
      await set(chosen.provider, other.model);
      const before = await own();
      assert.deepEqual(await call('models.choose', { chosen }), { value: null });
      assert.deepEqual(chat.chosen, chosen);
      assert.deepEqual(await own(), before);
      await call('models.choose', { chosen: null });
      assert.deepEqual(await own(), before);
      assert.deepEqual(local.asked, []);
    });
    const cases = [`
      )
      .replace(
        /await t.test\('keys are used, renamed and removed'[\s\S]*?(?=\n    \}\);)/u,
        `await t.test('the app refuses all four provider changes', async () => {
      const one = { provider: 'openai', id: 'default' };
      for (const [name, values] of [
        ['keys.add', { provider: 'openai', label: 'Oven' }],
        ['keys.use', one],
        ['keys.rename', { ...one, label: 'Oven' }],
        ['keys.remove', one],
      ] as const) assert.deepEqual(await call(name, values), { code: 'keys_never' }, name);
      assert.equal((await read()).keys, 'never');
      assert.deepEqual(local.asked, []);`
      )
  );
}

export function windowsFixtures(copy, change) {
  // The app-death probe reserves stdout for its exact ready handshake.
  const dies = join(copy, 'lumen-dies.ts');
  const timed = change(
    readFileSync(dies, 'utf8'),
    'const engine = await startEngine(',
    "const before = performance.now(); console.error('proof starting child'); const engine = await startEngine("
  );
  writeFileSync(
    dies,
    change(
      timed,
      'await engine.ready;',
      "await engine.ready; console.error('proof startup ms ' + Math.round(performance.now() - before));"
    )
  );
  copyFileSync(
    new URL('./windows-observe.mjs', import.meta.url),
    join(copy, 'windows-observe.mjs')
  );
  const help = join(copy, 'lumen-help.ts');
  writeFileSync(
    help,
    "import { retain } from './windows-observe.mjs';\n" +
      change(
        readFileSync(help, 'utf8'),
        't.after(() => rmSync(folder, { recursive: true, force: true }));',
        'retain(folder);'
      )
  );
  for (const file of [
    'ai-models-real.test.ts',
    'chat-real.test.ts',
    'chat-search-real.test.ts',
    'native-chat-real.test.ts',
    'engine-session.ts',
    'lumen-engine.test.ts',
  ]) {
    const path = join(copy, file);
    let text = readFileSync(path, 'utf8');
    if (file === 'ai-models-real.test.ts') text = models(text);
    if (
      [
        'ai-models-real.test.ts',
        'chat-real.test.ts',
        'chat-search-real.test.ts',
      ].includes(file)
    ) {
      text =
        "import { stopForCleanup } from './windows-observe.mjs';\n" +
        change(
          text,
          't.after(() => engine.stop());',
          't.after(() => stopForCleanup(engine));'
        );
    }
    if (file === 'lumen-engine.test.ts') {
      text = change(
        text,
        '.then((engine) => engine.ready)',
        '.then((engine) => engine.ready.finally(engine.stop))'
      );
    }
    writeFileSync(
      path,
      change(
        text,
        "from '../src/main/lumen/engine.ts'",
        "from './windows-observe.mjs'"
      )
    );
  }
}
