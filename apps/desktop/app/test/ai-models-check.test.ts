import assert from 'node:assert/strict';
import test from 'node:test';
import { KEY_ANSWERS } from '../src/shared/ai-models.ts';
import { aModelsApp, KEY, SECOND, SECRET } from './ai-models-help.ts';

const ADD = { provider: 'openai', label: 'Shop' };
const ONE = { provider: 'openai', id: SECOND.id };
const SLOTS = '/api/keys/openai/slots';
const CHECK = `POST ${SLOTS}/${SECOND.id}/check`;

test('a check is about this key, and says only what the service said', async (t) => {
  const { call, changesSent, say } = await aModelsApp(t);
  for (const answer of KEY_ANSWERS) {
    say.other.set(CHECK, { body: { answer, detail: SECRET } });
    assert.deepEqual(await call('keys.check', ONE), { value: answer });
  }
  const sent = changesSent();
  assert.ok(sent.every(({ method, url }) => `${method} ${url}` === CHECK));
  assert.ok(sent.every(({ body }) => body === ''));
  // An answer that nobody here knows is no answer, and isn't shown.
  say.other.set(CHECK, { body: { answer: SECRET } });
  const odd = await call('keys.check', ONE);
  assert.ok('code' in odd && !JSON.stringify(odd).includes(SECRET));
});

test('nothing but the press of the person asks a service', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  await call('models.state');
  await call('keys.add', ADD);
  await call('keys.use', ONE);
  assert.ok(changesSent().every(({ url }) => !url.endsWith('/check')));
  const before = changesSent().length;
  now.clicked = false;
  assert.equal(await call('keys.check', ONE), 'failed');
  now.clicked = true;
  assert.deepEqual(await call('keys.check', { ...ONE, id: 'ffffffff' }), {
    code: 'key_slot_changed',
  });
  now.files = false;
  assert.deepEqual(await call('keys.check', ONE), { code: 'app_unconfirmed' });
  assert.equal(changesSent().length, before);
});

test('each reason of the engine reaches the page as it is', async (t) => {
  const { call, say } = await aModelsApp(t);
  for (const [status, error, code] of [
    [409, 'offline_on', 'offline_on'],
    [409, 'offline_stopped', 'offline_stopped'],
    [403, 'project_stays_here', 'project_stays_here'],
    [409, 'web_ours', 'web_ours'],
    [403, 'key_denied', 'key_denied'],
    [503, 'key_unavailable', 'key_unavailable'],
    [404, 'not_found', 'cannot_check'],
  ] as const) {
    say.other.set(CHECK, { status, body: { error } });
    assert.deepEqual(await call('keys.check', ONE), { code }, error);
  }
  for (const [status, error] of [
    [409, 'key_already_saved'],
    [503, 'keychain_unavailable'],
    [503, 'key_file_busy'],
    [503, 'key_change_running'],
    [409, 'data_folder_changed'],
  ] as const) {
    say.other.set(`POST ${SLOTS}`, { status, body: { error } });
    const answer = await call('keys.add', ADD);
    assert.deepEqual(answer, { code: error });
    assert.ok(!JSON.stringify(answer).includes(KEY));
  }
});

test('a replaced key is saved, also when a later step fails', async (t) => {
  const { call, changesSent, say } = await aModelsApp(t);
  say.openai.active = SECOND.id;
  say.other.set('PUT /api/keys/openai/active', {
    status: 500,
    body: { error: 'internal_error' },
  });
  // The old one may still be in use, so it stays.
  assert.deepEqual(await call('keys.replace', { ...ADD, id: SECOND.id }), {
    value: { id: '89abcdef', isUsed: false, removed: false },
  });
  assert.ok(changesSent().every(({ method }) => method !== 'DELETE'));
  say.other.clear();
  say.other.set(`DELETE ${SLOTS}/${SECOND.id}`, {
    status: 500,
    body: { error: 'internal_error' },
  });
  assert.deepEqual(await call('keys.replace', { ...ADD, id: SECOND.id }), {
    value: { id: '89abcdef', isUsed: true, removed: false },
  });
});
