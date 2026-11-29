import { describe, expect, it } from 'vitest';
import {
  Awareness,
  applyAwarenessUpdate,
  encodeAwarenessUpdate,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import { awarenessRemoval, normalizeAwarenessUpdate } from './awareness';
import {
  MIRA_AWARENESS_CLIENT_ID,
  MIRA_DOCUMENT_USER_ID,
  miraAwarenessUpdate,
  readMiraAwareness,
} from './mira-presence';

describe('authenticated cursor wire boundary', () => {
  it('relays only the cursor identity and position in a restricted room', () => {
    const doc = new Y.Doc();
    const receiveDoc = new Y.Doc();
    const sender = new Awareness(doc);
    const receive = new Awareness(receiveDoc);
    try {
      sender.setLocalState({
        user: {
          id: 'spoof',
          name: 'Alex',
          color: '#123456',
          email: 'alex@example.invalid',
          accountId: '10000000-0000-4000-8000-000000000001',
        },
        cursor: { anchor: 1, head: 2 },
        extra: '10000000-0000-4000-8000-000000000002',
      });
      const normalized = normalizeAwarenessUpdate(
        encodeAwarenessUpdate(sender, [doc.clientID]),
        'actor',
        undefined,
        true
      )!;
      applyAwarenessUpdate(receive, normalized.update, 'fixture');
      expect(receive.getStates().get(doc.clientID)).toEqual({
        user: { id: 'actor', name: 'Alex', color: '#123456' },
        cursor: { anchor: 1, head: 2 },
      });
    } finally {
      sender.destroy();
      receive.destroy();
      doc.destroy();
      receiveDoc.destroy();
    }
  });

  it('binds a forged user identity to the signed actor and ignores other clients', () => {
    const doc = new Y.Doc();
    const peerDoc = new Y.Doc();
    const receiveDoc = new Y.Doc();
    const sender = new Awareness(doc);
    const peer = new Awareness(peerDoc);
    const receive = new Awareness(receiveDoc);
    try {
      sender.setLocalState({
        user: { id: 'spoof', name: 'Alex' },
        cursor: { anchor: 1 },
      });
      const normalized = normalizeAwarenessUpdate(
        encodeAwarenessUpdate(sender, [doc.clientID]),
        'actor'
      )!;
      applyAwarenessUpdate(receive, normalized.update, 'fixture');
      expect(receive.getStates().get(doc.clientID)).toMatchObject({
        user: { id: 'actor' },
        cursor: { anchor: 1 },
      });
      peer.setLocalState({ user: { id: 'other' } });
      expect(
        normalizeAwarenessUpdate(
          encodeAwarenessUpdate(peer, [peerDoc.clientID]),
          'actor',
          doc.clientID
        )
      ).toBeNull();
      applyAwarenessUpdate(
        receive,
        awarenessRemoval(doc.clientID, normalized.clock),
        'fixture'
      );
      expect(receive.getStates().has(doc.clientID)).toBe(false);
    } finally {
      sender.destroy();
      peer.destroy();
      receive.destroy();
      doc.destroy();
      peerDoc.destroy();
      receiveDoc.destroy();
    }
  });
  it('rejects oversized and malformed binary frames', () => {
    expect(() =>
      normalizeAwarenessUpdate(new Uint8Array(17000), 'actor')
    ).toThrow('Awareness exceeds limit');
    expect(() =>
      normalizeAwarenessUpdate(new Uint8Array([1]), 'actor')
    ).toThrow();
  });
  it('strips client-claimed Mira identity so only the trusted path can show Mira', () => {
    const doc = new Y.Doc();
    const receiveDoc = new Y.Doc();
    const sender = new Awareness(doc);
    const receive = new Awareness(receiveDoc);
    try {
      sender.setLocalState({
        user: { id: MIRA_DOCUMENT_USER_ID, name: 'Mira • Chat', isMira: true },
        mira: { source: 'chat', activeTabId: 'primary' },
        isMira: true,
      });
      const normalized = normalizeAwarenessUpdate(
        encodeAwarenessUpdate(sender, [doc.clientID]),
        'actor'
      )!;
      applyAwarenessUpdate(receive, normalized.update, 'fixture');
      const state = receive.getStates().get(doc.clientID)!;
      expect(state).toEqual({ user: { id: 'actor', name: 'Mira • Chat' } });
      expect(readMiraAwareness(doc.clientID, state)).toBeNull();
    } finally {
      sender.destroy();
      receive.destroy();
      doc.destroy();
      receiveDoc.destroy();
    }
  });
  it('refuses sockets that claim the reserved Mira awareness client', () => {
    expect(() =>
      normalizeAwarenessUpdate(
        miraAwarenessUpdate({ source: 'live', activeTabId: 'primary' }),
        'actor'
      )
    ).toThrow('Reserved awareness client');
    expect(MIRA_AWARENESS_CLIENT_ID).toBeGreaterThan(0);
  });
});

it('limits Docs cursor data to bounded relative positions', () => {
  const doc = new Y.Doc();
  const remote = new Y.Doc();
  const sender = new Awareness(doc);
  const receiver = new Awareness(remote);
  const actor = { name: 'editor', color: '#123456' };
  const point = {
    tname: 'prosemirror',
    type: null,
    item: { client: 1, clock: 2 },
    assoc: 0,
  };
  try {
    for (const [cursor, expected] of [
      [
        { anchor: point, head: point },
        { anchor: point, head: point },
      ],
      [
        { anchor: point, head: { ...point, arbitrary: 'x'.repeat(3000) } },
        undefined,
      ],
      [{ anchor: { tname: 'other' }, head: point }, undefined],
    ] as const) {
      sender.setLocalState({ cursor });
      const normalized = normalizeAwarenessUpdate(
        encodeAwarenessUpdate(sender, [doc.clientID]),
        'actor',
        undefined,
        true,
        actor
      )!;
      expect(
        Buffer.from(normalized.update).toString('base64').length
      ).toBeLessThan(1024);
      applyAwarenessUpdate(receiver, normalized.update, null);
      expect(receiver.getStates().get(doc.clientID)?.cursor).toEqual(expected);
    }
  } finally {
    sender.destroy();
    receiver.destroy();
    doc.destroy();
    remote.destroy();
  }
});
