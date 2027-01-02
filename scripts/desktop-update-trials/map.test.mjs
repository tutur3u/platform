import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { answerByMap } from './map.mjs';

test('whole, cut, held, taken back and missing', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'map-'));
  const file = join(folder, 'a.zip');
  writeFileSync(file, Buffer.alloc(3_000_000, 7));
  const seen = [];
  const map = (value) =>
    writeFileSync(join(folder, 'map.json'), JSON.stringify(value));
  const server = createServer((request, response) => {
    if (!answerByMap(folder, request, response, (line) => seen.push(line)))
      response.writeHead(500).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const at = `http://127.0.0.1:${server.address().port}`;
  const get = (path) => fetch(at + path).then((it) => it.arrayBuffer());
  try {
    assert.equal((await fetch(`${at}/l.json`)).status, 500);
    map({ '/l.json': { text: '{}' }, '/a.zip': { file } });
    assert.equal((await get('/l.json?x=1')).byteLength, 2);
    assert.equal((await get('/a.zip')).byteLength, 3_000_000);
    assert.equal((await fetch(`${at}/b.zip`)).status, 404);
    map({ '/a.zip': { file, cutAt: 0.5 } });
    await assert.rejects(get('/a.zip'));
    map({ '/a.zip': { file, holdAt: 0.5 } });
    const held = assert.rejects(get('/a.zip'));
    while (!seen.some((line) => line.endsWith('zip holds'))) await sleep(20);
    map({});
    await held;
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
