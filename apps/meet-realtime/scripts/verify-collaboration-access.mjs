import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';

function collaborationFixture(server, signRoomToken) {
  const ownerId = randomUUID();
  const editorId = randomUUID();
  const resourceId = randomUUID();
  const claims = {
    aud: 'tuturuuu.collaboration',
    kind: 'access',
    roomId: `playground:${resourceId}`,
    resourceId,
    ownerId,
    userId: ownerId,
    meetingId: randomUUID(),
    resource: 'playground',
    role: 'owner',
    displayName: 'Host',
    exp: Math.floor(Date.now() / 1000) + 60,
  };
  const policy = { downgrade: [editorId], viewerCursors: false, revision: 2 };

  async function seed() {
    const response = await server.fetch('/collaboration/seed', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${signRoomToken({ ...claims, kind: 'seed', viewerCursors: true, accessRevision: 1 })}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        files: [{ path: 'main.py', content: 'print("ready")' }],
        command: 'python main.py',
        revision: 1,
      }),
    });
    assert.equal(response.status, 200);
    await response.text();
  }

  function push({
    token = signRoomToken(claims),
    headers = {},
    method = 'POST',
    body = JSON.stringify(policy),
  } = {}) {
    return server.fetch('/collaboration/access', {
      method,
      headers: {
        ...(token && { Authorization: `Bearer ${token}` }),
        'Content-Type': 'application/json',
        ...headers,
      },
      body,
    });
  }

  return { claims, editorId, policy, push, seed };
}

export function testCollaborationAccess(server, signRoomToken, origin) {
  test(
    'collaboration access push revokes a live editor and fences cached edit tickets',
    { timeout: 15_000 },
    async (t) => {
      const { claims, editorId, push, seed } = collaborationFixture(
        server,
        signRoomToken
      );
      await seed();
      const join = signRoomToken({
        ...claims,
        kind: 'join',
        userId: editorId,
        role: 'editor',
        displayName: 'Editor',
        iat: Date.now(),
        viewerCursors: true,
        accessRevision: 1,
      });

      async function connect() {
        const response = await server.fetch(`/collaboration?token=${join}`, {
          headers: { Origin: origin, Upgrade: 'websocket' },
        });
        assert.equal(response.status, 101);
        const socket = response.webSocket;
        assert.ok(socket);
        t.after(() => socket.close());
        const frames = [];
        let notify = () => {};
        socket.addEventListener('message', ({ data }) => {
          frames.push(JSON.parse(data));
          notify();
        });
        socket.accept();
        return {
          send: (frame) => socket.send(JSON.stringify(frame)),
          async waitFor(matches, label) {
            const { promise, resolve, reject } = Promise.withResolvers();
            notify = () => {
              const frame = frames.find(matches);
              if (frame) resolve(frame);
            };
            const timer = setTimeout(
              () => reject(new Error(`Missing ${label}`)),
              3000
            );
            notify();
            try {
              return await promise;
            } finally {
              clearTimeout(timer);
              notify = () => {};
            }
          },
        };
      }

      const editor = await connect();
      const presence = {
        file: 'main.py',
        cursor: { line: 1, column: 1 },
        pointer: null,
      };
      editor.send({ type: 'presence', presence });
      await editor.waitFor(
        (frame) =>
          frame.type === 'presence' &&
          frame.participants.some(
            (participant) =>
              participant.role === 'editor' && participant.cursor?.line === 1
          ),
        'editor cursor'
      );

      const response = await push();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { downgraded: 1 });
      assert.deepEqual(
        await editor.waitFor((frame) => frame.type === 'role', 'live demotion'),
        {
          type: 'role',
          role: 'viewer',
        }
      );
      await editor.waitFor(
        (frame) =>
          frame.type === 'presence' &&
          frame.participants.some(
            (participant) =>
              participant.role === 'viewer' &&
              participant.file === presence.file &&
              participant.cursor === null
          ),
        'viewer presence with cursor hidden'
      );
      editor.send({ type: 'update', update: 'AA==' });
      await editor.waitFor(
        (frame) => frame.type === 'rejected',
        'rejection of live editor update'
      );

      const replay = await connect();
      replay.send({ type: 'update', update: 'AA==' });
      await replay.waitFor(
        (frame) => frame.type === 'rejected',
        'rejection of cached editor update'
      );
    }
  );

  test('collaboration access rejects unauthorized or invalid pushes without advancing policy', async () => {
    const { claims, policy, push, seed } = collaborationFixture(
      server,
      signRoomToken
    );
    await seed();
    const forgedHeader = { 'x-collaboration-ticket': JSON.stringify(claims) };
    const cases = [
      ['no credential', { token: '' }, 401],
      ['untrusted internal header', { token: '', headers: forgedHeader }, 401],
      [
        'tampered claims',
        {
          token:
            signRoomToken({ ...claims, roomId: 'other' }).split('.')[0] +
            '.' +
            signRoomToken(claims).split('.')[1],
        },
        401,
      ],
      [
        'wrong audience',
        { token: signRoomToken({ ...claims, aud: 'tuturuuu.meet' }) },
        401,
      ],
      [
        'expired credential',
        { token: signRoomToken({ ...claims, exp: 1 }) },
        401,
      ],
      [
        'join credential',
        { token: signRoomToken({ ...claims, kind: 'join' }) },
        403,
      ],
      [
        'unseeded room',
        { token: signRoomToken({ ...claims, roomId: 'unseeded' }) },
        403,
      ],
      [
        'wrong room owner',
        { token: signRoomToken({ ...claims, ownerId: randomUUID() }) },
        403,
      ],
      [
        'wrong resource id',
        { token: signRoomToken({ ...claims, resourceId: randomUUID() }) },
        403,
      ],
      [
        'wrong resource type',
        { token: signRoomToken({ ...claims, resource: 'problem' }) },
        403,
      ],
      [
        'wrong meeting',
        { token: signRoomToken({ ...claims, meetingId: randomUUID() }) },
        403,
      ],
      [
        'editor credential with forged owner header',
        {
          token: signRoomToken({ ...claims, role: 'editor' }),
          headers: forgedHeader,
        },
        403,
      ],
      ['non-POST request', { method: 'PUT' }, 403],
      [
        'invalid body',
        { body: JSON.stringify({ ...policy, downgrade: ['invalid'] }) },
        400,
      ],
      ['oversize body', { body: ' '.repeat(8193) }, 413],
    ];
    for (const [label, options, status] of cases) {
      const response = await push(options);
      assert.equal(response.status, status, label);
      await response.text();
    }

    // The legitimate lower revision would be stale had a denial advanced policy.
    const response = await push({
      body: JSON.stringify({ ...policy, revision: 1 }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { downgraded: 0 });
  });
}
