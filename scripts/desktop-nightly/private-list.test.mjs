import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { request } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { readRelease } from '../../apps/desktop/app/src/main/update-notice.ts';
import {
  asked,
  changedList,
  hintsOf,
  HOST,
  nameAnswer,
  offer,
} from './private-list.mjs';
import { updateFeed } from './release-files.mjs';

const folder = mkdtempSync(join(tmpdir(), 'private-list-'));
const list = join(folder, 'list');
const zip = join(folder, 'zip');
writeFileSync(list, '{"currentRelease":"1.0.3"}\n');
writeFileSync(zip, 'made up');
const LIST = '/desktop/download/latest/releases.json';
const ZIP = '/desktop/download/1.0.3/Tuturuuu-macos-arm64.zip';

offer(folder, { id: 'none', version: '1.0.3', list, zip });
const script = join(import.meta.dirname, 'private-list.mjs');
const child = spawn(process.execPath, [script, folder, '0'], {
  stdio: 'ignore',
});
after(() => {
  child.kill();
  rmSync(folder, { recursive: true });
});

/** Without `ca` it knows only the usual roots, as a Mac does by itself. */
async function get(path, ca = undefined, name = HOST) {
  for (let i = 0; i < 100 && !existsSync(join(folder, 'ready')); i += 1)
    await sleep(100);
  const port = Number(readFileSync(join(folder, 'ready'), 'utf8'));
  return new Promise((resolve, reject) => {
    const options = { host: '127.0.0.1', port, path, ca, agent: false };
    const headers = { host: name };
    request({ ...options, headers, servername: name }, (response) => {
      let body = '';
      response.on('data', (part) => {
        body += part;
      });
      response.on('end', () => resolve({ status: response.statusCode, body }));
    })
      .on('error', reject)
      .end();
  });
}
const root = (name = 'root') =>
  readFileSync(join(folder, `${name}.pem`), 'utf8');
const kinds = (id) => asked(folder, id).map(({ kind }) => kind);

test('whoever does not trust the root gets nothing, and that is noted', async () => {
  await assert.rejects(get(LIST));
  await sleep(200);
  assert.deepEqual(kinds('none'), ['refused']);
});

test('it answers the list and the zip byte for byte, and nothing else', async () => {
  offer(folder, { id: 'usual', version: '1.0.3', list, zip });
  const answer = await get(LIST, root());
  assert.equal(answer.body, readFileSync(list, 'utf8'));
  assert.equal((await get(ZIP, root())).body, 'made up');
  const others = ['/', '/desktop/download/1.0.4/Tuturuuu-macos-arm64.zip'];
  for (const path of [...others, '/desktop/download/latest.json?a=secret'])
    assert.equal((await get(path, root())).status, 404);
  await sleep(200);
  const seen = asked(folder, 'usual').filter(({ kind }) => kind === 'asked');
  assert.deepEqual(
    seen.map(({ path, status }) => `${path} ${status}`),
    [
      `${LIST} 200`,
      `${ZIP} 200`,
      '/ 404',
      `${others[1]} 404`,
      '/desktop/download/latest.json 404',
    ]
  );
  const sent = asked(folder, 'usual').filter(({ kind }) => kind === 'sent');
  const sum = createHash('sha256').update('made up').digest('hex');
  assert.equal(sent.length, 2);
  assert.deepEqual(
    [sent[1].path, sent[1].bytes, sent[1].sum, sent[1].isWhole],
    [ZIP, 7, sum, true]
  );
  // The certificate is for no other name.
  await assert.rejects(get(LIST, root(), 'example.com'));
});

test('after the list, a stranger answers until the next offer', async () => {
  offer(folder, { id: 'turn', version: '1.0.3', list, zip, stranger: true });
  assert.equal((await get(LIST, root())).status, 200);
  await assert.rejects(get(LIST, root()));
  assert.equal((await get(LIST, root('stranger'))).status, 200);
  await sleep(200);
  assert.ok(kinds('turn').includes('refused'));
  offer(folder, { id: 'back', version: '1.0.3', list, zip });
  assert.equal((await get(LIST, root())).status, 200);
});

test('a changed list differs in these fields alone, and the app reads it', () => {
  const published = '2026-12-26T01:00:00.000Z';
  const file = { sha256: 'a'.repeat(64), size: 7 };
  const signed = `${JSON.stringify(updateFeed('1.0.3', published, file), null, 2)}\n`;
  assert.equal(changedList(signed, file), signed);
  const other = { sha256: 'b'.repeat(64), size: 8 };
  const changed = changedList(signed, other);
  assert.deepEqual(JSON.parse(changed), updateFeed('1.0.3', published, other));
  assert.deepEqual(readRelease(changed), {
    version: '1.0.3',
    published: Date.parse(published),
  });
});

const question = (name, type) =>
  Buffer.concat([
    Buffer.from([7, 9, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
    ...name
      .split('.')
      .map((it) => Buffer.from([it.length, ...Buffer.from(it, 'latin1')])),
    Buffer.from([0, 0, type, 0, 1]),
  ]);

test('it answers the name with this Mac, and says nothing about HTTPS', async () => {
  offer(folder, { id: 'names', version: '1.0.3', list, zip });
  const socket = createSocket('udp4');
  after(() => socket.close());
  const port = Number(readFileSync(join(folder, 'names'), 'utf8'));
  const ask = (name, type) =>
    new Promise((resolve) => {
      socket.once('message', resolve);
      socket.send(question(name, type), port, '127.0.0.1');
    });
  const here = await ask(HOST, 1);
  assert.deepEqual([...here.subarray(0, 8)], [7, 9, 0x85, 0x80, 0, 1, 0, 1]);
  assert.deepEqual([...here.subarray(-4)], [127, 0, 0, 1]);
  assert.deepEqual([...(await ask(HOST, 28)).subarray(-3)], [0, 0, 1]);
  assert.deepEqual([...(await ask(`ready-1.${HOST}`, 1)).subarray(-1)], [1]);
  // There is such a name, but no such record.
  const https = await ask(HOST, 65);
  assert.deepEqual([...https.subarray(2, 8)], [0x85, 0x80, 0, 1, 0, 0]);
  assert.equal(https.length, question(HOST, 65).length);
  assert.deepEqual(
    asked(folder, 'names').map(({ type }) => type),
    [1, 28, 1, 65]
  );
  for (const other of ['example.com', `meet.${HOST}`, `not-${HOST}`])
    assert.equal(nameAnswer(question(other, 1)).reply, null);
  assert.throws(() => nameAnswer(Buffer.from('no question')));
});

test('it finds the addresses in a record of the type HTTPS', () => {
  const wanted = [
    '104.26.2.226',
    '172.67.70.157',
    '2606:4700:0020:0000:0000:0000:681a:02e2',
  ];
  const hex =
    '0001000001000602683302683200040008681A02E2AC43469D000600102606470000200000 00000000681A02E2';
  assert.deepEqual(hintsOf(`\\# 45 ${hex}\n`), wanted);
  assert.deepEqual(
    hintsOf('1 . alpn="h3,h2" ipv4hint=104.26.2.226,172.67.70.157'),
    wanted.slice(0, 2)
  );
  assert.deepEqual(hintsOf(''), []);
});

test('no key is ever in a file', () => {
  for (const name of readdirSync(folder))
    assert.doesNotMatch(readFileSync(join(folder, name), 'utf8'), /PRIVATE/u);
});
