import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { RealtimeChannel } from '../../../packages/realtime/src/channels/channel';
import { signRealtimePayload } from '../../../packages/realtime/src/core/token';
import { startLocalWorker } from './local-worker';

// Both clients use the portable channel transport. No device or production
// account is involved in this Worker contract check.
const worker = await startLocalWorker();
const topic = `task-board-${randomUUID()}`;
const nativeId = randomUUID();
const webId = randomUUID();
let renewals = 0;
let messages = 0;
let replies = 0;

function peer(userId: string) {
  return new RealtimeChannel(topic, {}, async (renewal) => {
    if (renewal && userId === nativeId) renewals++;
    return {
      endpoint: 'ws://127.0.0.1:8876/channels',
      token: signRealtimePayload(
        {
          aud: 'tuturuuu.channels',
          kind: 'join',
          topic,
          userId,
          role: 'editor',
          exp: Math.floor(Date.now() / 1000) + 60,
        },
        worker.secret
      ),
      user: { id: userId, user_metadata: {} },
      role: 'editor' as const,
    };
  });
}

async function until(condition: () => boolean, timeout: number, label: string) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    assert(Date.now() < deadline, label);
    await Bun.sleep(100);
  }
}

const web = peer(webId);
const mobile = peer(nativeId);
const cursor = { x: 0.25, y: 0.75 };
type Session = { user_id: string; user: { id: string }; cursor: typeof cursor };
const presence = () => web.presenceState<Session>()[nativeId] ?? [];
try {
  let joins = 0;
  web.on<{ source: string }>(
    'broadcast',
    { event: 'native:hello' },
    ({ payload }) => {
      if (payload.source !== 'mobile') return;
      messages++;
      void web.send({
        type: 'broadcast',
        event: 'web:reply',
        payload: { source: 'web' },
      });
    }
  );
  mobile.on<{ source: string }>(
    'broadcast',
    { event: 'web:reply' },
    ({ payload }) => {
      if (payload.source === 'web') replies++;
    }
  );
  for (const channel of [web, mobile]) {
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') joins++;
    });
  }
  await until(() => joins === 2, 10000, 'Both peers must join');
  await mobile.track({ user_id: 'spoof', user: { id: 'spoof' }, cursor });
  await until(() => presence().length === 1, 5000, 'Missing mobile presence');
  const ref = presence()[0]?.presence_ref;
  assert(ref);
  // Cross the 45-second refresh and the original ticket expiry.
  await until(() => renewals > 0, 55000, 'Missing ticket renewal');
  await Bun.sleep(17000);
  await mobile.send({
    type: 'broadcast',
    event: 'native:hello',
    payload: { source: 'mobile' },
  });
  await until(() => replies > 0, 5000, 'Missing web reply');
  assert.equal(messages, 1);
  assert.equal(replies, 1);
  assert.equal(joins, 2);
  assert.equal(presence().length, 1);
  assert.equal(presence()[0]?.presence_ref, ref);
  assert.equal(presence()[0]?.user_id, nativeId);
  assert.equal(presence()[0]?.user.id, nativeId);
  assert.deepEqual(presence()[0]?.cursor, cursor);
  await mobile.unsubscribe();
  await until(
    () => presence().length === 0,
    2000,
    'Presence survived disconnect'
  );
} finally {
  await Promise.allSettled([mobile.unsubscribe(), web.unsubscribe()]);
  await worker.stop();
}
