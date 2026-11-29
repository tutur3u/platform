import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DOCS_UPDATE_BYTES,
  type DocsScope,
  richTextDocumentContent,
  Y,
} from '@tuturuuu/realtime/documents/server';
import { controlRoom } from './control-room';
import { localWorker } from './local-worker';
import { platformFixture } from './platform-fixture';
import { postgresFixture } from './postgres';
import { connect as openClient, until } from './socket-client';

const origin = 'http://127.0.0.1:8795';
const base = 'http://127.0.0.1:8794';
const room = {
  workspace: crypto.randomUUID(),
  document: crypto.randomUUID(),
  epoch: '',
};
const failure = {
  workspace: room.workspace,
  document: crypto.randomUUID(),
  epoch: '',
};
const expiring = { ...failure, document: crypto.randomUUID() };
const unseeded = { ...failure, document: crypto.randomUUID() };
const actor = crypto.randomUUID();
const peer = crypto.randomUUID();
const serviceSecret =
  process.env.DOCS_DRILL_SERVICE_SECRET ?? crypto.randomUUID();
const stopSecret = crypto.randomUUID();
const ticketSecret = crypto.randomUUID();
const root = await mkdtemp(join(tmpdir(), 'ttr-docs-'));
let db: ReturnType<typeof postgresFixture> | undefined;
let fixture: ReturnType<typeof Bun.serve> | undefined;
const lease = Date.now() + 10 * 60_000;
const shortLease = Date.now() + 20_000;
const leaseFor = (scope: DocsScope) =>
  scope.document === expiring.document ? shortLease : lease;
const publishCalls: { document: string; at: number; status?: number }[] = [];
let stopCalls = 0;
let releaseCheckpoint: (() => void) | undefined;
const sockets = new Set<WebSocket>();

function variables(scope: DocsScope) {
  return {
    workspace: scope.workspace,
    document: scope.document,
    epoch: scope.epoch,
  };
}

const seedDoc = new Y.Doc();
const paragraph = new Y.XmlElement('paragraph');
const text = new Y.XmlText();
text.insert(0, 'seed ');
paragraph.insert(0, [text]);
seedDoc.getXmlFragment('prosemirror').insert(0, [paragraph]);
const seed = new Uint8Array(Y.encodeStateAsUpdate(seedDoc));
seedDoc.destroy();
const source = JSON.stringify(richTextDocumentContent(seed));

function control(
  operation: Parameters<typeof controlRoom>[0],
  scope: DocsScope
) {
  return controlRoom(operation, scope, {
    base,
    seed,
    serviceSecret,
    stopSecret,
    lease: leaseFor(scope),
  });
}

function connect(scope: DocsScope, user = actor, ttl = 60) {
  const client = openClient(scope, user, ttl, ticketSecret, origin);
  sockets.add(client.socket);
  return client;
}

const worker = localWorker({
  root,
  origin,
  base,
  ticketSecret,
  serviceSecret,
  stopSecret,
  documentIds: [
    room.document,
    failure.document,
    expiring.document,
    unseeded.document,
  ],
});

function edit(doc: Y.Doc, word: string) {
  const before = Y.encodeStateVector(doc);
  const node = doc.getXmlFragment('prosemirror').get(0) as Y.XmlElement;
  (node.get(0) as Y.XmlText).insert(5, word);
  return Y.encodeStateAsUpdate(doc, before);
}

try {
  db = postgresFixture(root);
  db.run(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema private;
    create table public.workspace_documents (id uuid primary key, ws_id uuid not null, name text, content jsonb);
    create table private.meeting_documents (document_id uuid unique references public.workspace_documents(id));
    grant usage on schema private to service_role;
    grant select, update, delete on public.workspace_documents to authenticated;
  `);
  db.run(`begin; ${await Bun.file(db.migration).text()} commit;`);
  for (const scope of [room, failure, expiring, unseeded]) {
    db.run(
      `insert into public.workspace_documents values (:'document', :'workspace', 'Fixture', :'content');`,
      { ...variables(scope), content: source }
    );
    scope.epoch = db.run(
      `set role service_role;
      select private.docs_realtime_claim(:'workspace', :'document', :'content', :'seed', :'lease')->>'epoch';`,
      {
        ...variables(scope),
        content: source,
        seed: Buffer.from(seed).toString('base64'),
        lease: new Date(leaseFor(scope)).toISOString(),
      }
    );
  }
  db.run(
    `set role service_role;
    select private.docs_realtime_claim(:'workspace', :'document', null, null, null, :'epoch') from generate_series(1, 241);`,
    variables(room)
  );
  assert.equal(
    db.run(
      `select joins from private.docs_realtime_rooms where document_id = :'document';`,
      variables(room)
    ),
    '1'
  );
  const blocked = db.query(
    `set role authenticated;
    update public.workspace_documents set content = '{}' where id = :'document';`,
    variables(room)
  );
  assert.match(blocked.stderr.toString(), /Live document content is owned/);
  db.run(
    `set role authenticated; update public.workspace_documents set name = 'Retitled' where id = :'document';`,
    variables(room)
  );
  assert.equal(
    db.run(
      `select name from public.workspace_documents where id = :'document';`,
      variables(room)
    ),
    'Retitled'
  );

  fixture = platformFixture({
    db,
    serviceSecret,
    failureDocument: failure.document,
    publishCalls,
    onStop: () => {
      stopCalls++;
    },
    holdCheckpoint: (release) => {
      releaseCheckpoint = release;
    },
  });
  await worker.start();
  for (const scope of [room, failure, expiring])
    assert.equal((await control('initialize', scope)).status, 204);
  const expired = connect(room, actor, -1);
  assert.notEqual(
    await expired.closed,
    1000,
    'expired ticket upgrade must fail'
  );
  const a = connect(room);
  const b = connect(room, peer);
  const spare = Array.from({ length: 6 }, () =>
    connect(room, crypto.randomUUID())
  );
  const [seedA, seedB] = await Promise.all([
    a.wait('docs-snapshot'),
    b.wait('docs-snapshot'),
    ...spare.map((socket) => socket.wait('docs-snapshot')),
  ]);
  const ninth = connect(room);
  assert.equal(await ninth.closed, 1006, 'ninth WebSocket rejected');
  for (const entry of spare) entry.socket.close();

  const docA = new Y.Doc();
  const docB = new Y.Doc();
  Y.applyUpdate(docA, Uint8Array.from(seedA.update));
  Y.applyUpdate(docB, Uint8Array.from(seedB.update));
  const delta = edit(docA, 'A');
  a.change(1, delta);
  b.change(1, edit(docB, 'B'));
  const [ackA, ackB, deltaA, deltaB] = await Promise.all([
    a.wait('docs-ack'),
    b.wait('docs-ack'),
    a.wait('docs-delta'),
    b.wait('docs-delta'),
  ]);
  assert.equal(ackA.cursor, ackB.cursor, 'parallel edits persist in one batch');
  Y.applyUpdate(docA, Uint8Array.from(deltaA.update));
  Y.applyUpdate(docB, Uint8Array.from(deltaB.update));
  assert.deepEqual(Y.encodeStateAsUpdate(docA), Y.encodeStateAsUpdate(docB));
  a.change(2, delta);
  assert.equal(
    (await a.wait('docs-ack')).cursor,
    1,
    'durable duplicate is acknowledged without a new batch'
  );

  const invalid = connect(room);
  await invalid.wait('docs-snapshot');
  const foreign = new Y.Doc();
  foreign.getText('other').insert(0, 'ignored');
  invalid.change(1, Y.encodeStateAsUpdate(foreign));
  foreign.destroy();
  assert.equal(await invalid.closed, 1008);
  const oversize = connect(room);
  await oversize.wait('docs-snapshot');
  oversize.change(1, new Uint8Array(DOCS_UPDATE_BYTES + 1));
  assert.equal(await oversize.closed, 1008);
  const short = connect(room, peer, 2);
  await short.wait('docs-snapshot');
  assert.equal(await short.closed, 1008, 'idle expired socket closes');

  await worker.close();
  await worker.start();
  const recovered = connect(room);
  const snapshot = await recovered.wait('docs-snapshot');
  assert.equal(snapshot.cursor, 1);
  assert.deepEqual(
    Uint8Array.from(snapshot.update),
    Y.encodeStateAsUpdate(docA)
  );
  await recovered
    .wait('document-checkpoint', 36_000)
    .then((event) => assert.equal(event.status, 'saved'));
  assert.equal(
    publishCalls.filter((call) => call.document === room.document).length,
    1
  );

  recovered.change(2, edit(docA, 'C'));
  await recovered.wait('docs-ack');
  const retry = connect(failure);
  await retry.wait('docs-snapshot');
  const failureDoc = new Y.Doc();
  Y.applyUpdate(failureDoc, seed);
  retry.change(1, edit(failureDoc, 'F'));
  await retry.wait('docs-ack');
  failureDoc.destroy();

  await until(() => releaseCheckpoint, 38_000, 'paused projection');
  assert.equal((await control('stop', room)).status, 204);
  releaseCheckpoint!();
  await until(
    () =>
      publishCalls.find(
        (call) => call.document === room.document && call.status === 409
      ),
    5000,
    'in-flight checkpoint fence'
  );
  assert.equal(await recovered.closed, 1008);
  assert.equal((await control('stop', room)).status, 204);
  assert.equal(stopCalls, 1);
  const recovery = await control('snapshot', room);
  assert.equal(recovery.status, 200);
  assert.equal(recovery.headers.get('x-docs-cursor'), '2');
  assert.equal(recovery.headers.get('x-docs-published'), '1');
  assert.deepEqual(
    new Uint8Array(await recovery.arrayBuffer()),
    Y.encodeStateAsUpdate(docA)
  );
  assert.equal(
    await connect(room).closed,
    1006,
    'old-epoch ticket revoked by durable stop'
  );
  await until(
    () =>
      publishCalls.filter((call) => call.document === failure.document)
        .length === 1,
    10_000,
    'first failed checkpoint'
  );
  await worker.close();
  await worker.start();
  assert.equal(await connect(room).closed, 1006, 'stop survived restart');
  await until(
    () =>
      publishCalls.filter((call) => call.document === failure.document)
        .length === 3,
    68_000,
    'remaining retry reservations'
  );
  await Bun.sleep(31_000);

  const attempts = publishCalls.filter(
    (call) => call.document === failure.document
  );
  assert.equal(attempts.length, 3);
  assert(attempts[1]!.at - attempts[0]!.at >= 29_900);
  assert(attempts[2]!.at - attempts[1]!.at >= 29_900);
  assert.deepEqual(
    publishCalls
      .filter((call) => call.document === room.document)
      .map((call) => call.status),
    [204, 409]
  );
  assert.equal(
    db.run(
      `select cursor from private.docs_realtime_rooms where document_id = :'document';`,
      variables(room)
    ),
    '1'
  );
  assert.equal(stopCalls, 1);
  assert.equal(
    await connect(failure).closed,
    1006,
    'exhausted room refuses rejoin'
  );
  await worker.close();
  await worker.start(false);
  assert.equal(
    (await control('stop', room)).status,
    204,
    'operator stop works with ingress off'
  );
  assert.equal(stopCalls, 1);
  for (const scope of [room, failure, expiring, unseeded]) {
    assert.equal((await control('recover', scope)).status, 204);
    assert.equal((await control('recover', scope)).status, 204);
    assert.equal(
      db.run(
        `select count(*) from private.docs_realtime_rooms where document_id = :'document';`,
        variables(scope)
      ),
      '0'
    );
  }
  assert.match(
    db.run(
      `select content from public.workspace_documents where id = :'document';`,
      variables(room)
    ),
    /C/
  );
  db.run(
    `set role authenticated; update public.workspace_documents set content = '{}' where id = :'document';`,
    variables(room)
  );
  db.run(
    `set role authenticated; delete from public.workspace_documents where id = :'document';`,
    variables(room)
  );
  assert(Date.now() > shortLease);
  docA.destroy();
  docB.destroy();
  console.info(
    'PASS: two concurrent updates in one durable batch, SQLite recovery across two restarts, 8 sockets, payload and idle-expiry limits.'
  );
  console.info(
    'PASS: projection calls [204, 409] for stopped room; one stop RPC; three 503 attempts across restart for failed room; 0 additional attempts during 31s quiet window.'
  );
  console.info(
    'PASS: SQL ownership fenced stale REST and held publication; recovery released stopped, exhausted, expired and unseeded rooms, and REST content updates and deletes resumed.'
  );
} finally {
  releaseCheckpoint?.();
  for (const socket of sockets) socket.close();
  await worker.close();
  fixture?.stop(true);
  db?.stop();
  await rm(root, { recursive: true, force: true });
}
