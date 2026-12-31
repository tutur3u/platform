import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import {
  addRecord,
  answersFromIt,
  call,
  keyPlace,
  readKey,
  saveKey,
} from '../../../desktop-nightly/lumen-use.mjs';
import { keysIn } from '../../../desktop-stable/proof.mjs';
import { PATHS } from '../../../desktop-canary/signed-use/mac.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { run, until } from '../../../desktop-canary/signed-use/mac.mjs';
import { TARGET, LUMEN_ITEM, NEWER } from '../../../desktop-stable/made-up.mjs';
import {
  engineFault,
  isProgram,
  processesIn,
} from '../../../desktop-stable/proof.mjs';
import { settingsFirst } from '../../../desktop-stable/settings.mjs';
import { ENGINE } from './contents.mjs';

const program = join(TARGET.app, ENGINE);
const current = () =>
  processesIn(
    run(
      'env',
      'TZ=UTC',
      'LC_ALL=C',
      'ps',
      '-axww',
      '-o',
      'pid=,ppid=,lstart=,args='
    )
  );
function running(started) {
  const path = join(TARGET.data, 'Lumen/data/lumen.pid');
  try {
    const note = JSON.parse(readFileSync(path, 'utf8'));
    return !engineFault(note, current(), {
      program,
      app: started.pid,
      since: started.since,
    });
  } catch {
    return false;
  }
}

export function closeOffer(started) {
  if (started.shows('^Not Now$', 0))
    assert(started.hands('press', '^Not Now$'));
}

async function openPrivateChat(started) {
  closeOffer(started);
  assert(started.hands('menu', ...LUMEN_ITEM));
  assert(
    await until(120, () => running(started)),
    'This launch did not start the Intel service'
  );
  assert(started.shows(NEWER.field, 60), 'Private chat field is missing');
  assert(running(started), 'Private chat requires this launch’s Intel service');
}

export async function acceptance(started) {
  closeOffer(started);
  await settingsFirst(
    started,
    'Tuturuuu',
    assert.ok,
    assert.ok,
    (seconds) => until(seconds, () => running(started)),
    () => !current().some(({ args }) => isProgram(args, program))
  );
  assert(running(started), 'Settings closed the service unexpectedly');
  await openPrivateChat(started);
  assert(
    started.shows('^No chats yet$', 60),
    'Chat never received an empty list'
  );
  assert(running(started), 'Chat has no active Intel service');
  console.log(
    'The app started the Intel service. AI models, Lumen settings and Chat loaded.'
  );

  const session = await checkedSession(started);
  const { list } = await addRecord(session);
  assert(list, 'The local model needs its stock record');
  assert.equal(await saveKey(session, 'sk-made-up-' + randomUUID()), '200');
  assert.equal(await keyPlace(session), 'keychain');
  const slot = await activeSlot(session);
  const saved = keyRecords();
  assert(saved.length > 0);
  assert(
    (await answersFromIt(session)).passed,
    'Local model received no record or supplied no answer'
  );
  const { value: chats } = await call(session, 'GET', 'chat');
  assert.equal(chats.length, 1);
  assert(chats[0].id);
  return { chat: chats[0], slot, saved };
}

function keyRecords() {
  return keysIn(
    run('security', 'dump-keychain', PATHS.keychain),
    'com.tutur3u.lumen'
  );
}

async function activeSlot(session) {
  const { value } = await call(session, 'GET', 'keys');
  const id = value.providers.find(
    (provider) => provider.name === 'openai'
  )?.active;
  assert(id);
  return id;
}

async function checkedSession(started) {
  assert(running(started));
  const home = join(TARGET.data, 'Lumen/data');
  const note = JSON.parse(readFileSync(join(home, 'lumen.pid'), 'utf8'));
  assert.equal(
    engineFault(note, current(), {
      program,
      app: started.pid,
      since: started.since,
    }),
    null
  );
  const origin = 'http://127.0.0.1:' + note.port;
  const anonymous = await fetch(origin + '/api/meta', {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(anonymous.status, 401);
  const session = {
    origin,
    secret: readFileSync(join(home, 'session-token'), 'utf8').trim(),
  };
  const { status, value } = await call(session, 'GET', 'meta');
  assert.equal(status, 200);
  assert.equal(value.format, 23);
  assert.equal(realpathSync(value.dataDir), realpathSync(home));
  assert(running(started));
  return session;
}

export async function persisted(started, { chat, slot, saved }) {
  await openPrivateChat(started);
  const title =
    '^' +
    (chat.title || 'How much rice is in stock?').replace(
      /[.*+?^${}()|[\]\\]/gu,
      '\\$&'
    );
  assert(started.shows(title, 60));
  assert(started.hands('press', title));
  assert(started.shows('^We have 12 kilos of rice[.]', 30));
  const session = await checkedSession(started);
  const { value } = await call(session, 'GET', 'chat/' + chat.id);
  assert.equal(value.turns.length, 1);
  assert.equal(value.turns[0].question, 'How much rice is in stock?');
  assert.equal(value.turns[0].answer, 'We have 12 kilos of rice.');
  assert.equal(await keyPlace(session), 'keychain');
  assert.equal(await readKey(session), '200');
  assert.equal(await activeSlot(session), slot);
  const currentKeys = keyRecords();
  assert(saved.every((key) => currentKeys.includes(key)));
  console.log(
    'Signed restart kept the local chat answer and the original Keychain slot'
  );
}
