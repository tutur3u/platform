import { describe, expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetRealtimeTokenPayloadSchema,
} from './index';
import {
  applyRoomDocuments,
  readRoomDocuments,
  roomDocumentAccess,
} from './room-documents';
import { MIRA_PRIVATE_NOTICE_VERSION } from './room-mira-private';
import type { RoomServiceState } from './room-service';

const account = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const tabId = '7f0c2e5a-4b1d-4c6e-8a9f-0d1e2f3a4b5c';
const now = 1_800_000_000_000;
const member = meetRealtimeTokenPayloadSchema.parse({
  exp: 2000000000,
  limits: {},
  meetingId,
  mode: 'call',
  role: 'speaker',
  roomId: 'room',
  scopes: ['meet:server', 'meet:workspace-member'],
  userId: account,
  accountId: account,
  wsId: '0f1a64f7-780f-4d30-9d72-5530f204e95c',
});
const outsider = { ...member, scopes: ['meet:server'] };
const host = { ...outsider, role: 'host' as const };

const admitted = (token = member): RoomServiceState =>
  admitOrHold(createMeetRoomSnapshot(), token, '2026-09-09T00:00:00Z').state;
const asViewer = (state: RoomServiceState): RoomServiceState => ({
  ...state,
  presence: Object.fromEntries(
    Object.entries(state.presence).map(([id, person]) => [
      id,
      { ...person, role: 'viewer' as const },
    ])
  ),
});
const absent = (state: RoomServiceState): RoomServiceState => ({
  ...state,
  presence: {},
});

function run(state: RoomServiceState, input: unknown, token = member) {
  const result = applyRoomDocuments(state, token, input, now);
  if (!result) throw new Error('Expected a document result');
  return result;
}
const create = { action: 'documents.create', tab: { id: tabId, kind: 'doc' } };

describe('meeting document access', () => {
  it('lets the host and present workspace members edit', () => {
    expect(roomDocumentAccess(admitted(host), host)).toBe('edit');
    expect(roomDocumentAccess(admitted(), member)).toBe('edit');
    expect(run(admitted(), create).status).toBeUndefined();
  });

  it('keeps people admitted from outside the workspace read-only', () => {
    const state = admitted(outsider);
    expect(roomDocumentAccess(state, outsider)).toBe('view');
    expect(run(state, { action: 'documents.access' }, outsider).body).toEqual({
      access: 'view',
    });
    expect(run(state, { action: 'documents.read' }, outsider).status).toBe(
      undefined
    );
    for (const input of [
      create,
      { action: 'documents.rename', tabId: 'primary', title: 'Mine' },
      { action: 'documents.close', tabId },
    ]) {
      expect(run(state, input, outsider)).toMatchObject({
        status: 403,
        body: { error: 'Document is read-only' },
      });
    }
  });

  it('keeps members holding the viewer media role read-only', () => {
    const state = asViewer(admitted());
    expect(roomDocumentAccess(state, member)).toBe('view');
    expect(run(state, create).status).toBe(403);
    expect(run(state, { action: 'documents.access' }).body).toEqual({
      access: 'view',
    });
  });

  it('applies the room viewer default and approvals before a member is present', () => {
    const state = absent(admitted());
    expect(roomDocumentAccess(state, member)).toBe('edit');
    const viewersByDefault = {
      ...state,
      settings: { ...state.settings, viewersByDefault: true },
    } as RoomServiceState;
    expect(roomDocumentAccess(viewersByDefault, member)).toBe('view');
    for (const [classMediaRole, access] of [
      ['promoted', 'edit'],
      ['speaker', 'edit'],
      ['viewer', 'view'],
    ] as const)
      expect(
        roomDocumentAccess(
          {
            ...viewersByDefault,
            approved: {
              [account]: {
                userId: account,
                displayName: 'Member',
                classMediaRole,
              },
            },
          } as RoomServiceState,
          member
        )
      ).toBe(access);
  });

  it('keeps an account with any viewer device read-only unless promoted', () => {
    const state = admitted();
    const [deviceId, person] = Object.entries(state.presence)[0]!;
    const speaker = { ...person, role: 'speaker' as const };
    const viewer = { ...person, role: 'viewer' as const };
    for (const presence of [
      { [deviceId]: speaker, second: viewer },
      { second: viewer, [deviceId]: speaker },
    ]) {
      const twoDevices = { ...state, presence } as RoomServiceState;
      expect(roomDocumentAccess(twoDevices, member)).toBe('view');
      expect(
        roomDocumentAccess(
          {
            ...twoDevices,
            approved: {
              [account]: {
                userId: account,
                displayName: 'Member',
                classMediaRole: 'promoted',
              },
            },
          } as RoomServiceState,
          member
        )
      ).toBe('edit');
    }
  });

  it('refuses Mira writes requested by a read-only participant', () => {
    const state = admitted(outsider);
    const requestId = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
    const editId = '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a';
    for (const input of [
      {
        action: 'documents.mira.presence',
        requestId,
        consentRevision: 1,
        presence: { activeTabId: 'primary', source: 'chat', status: 'editing' },
      },
      {
        action: 'documents.mira.edit',
        consentRevision: 1,
        edit: {
          id: editId,
          tabId: 'primary',
          source: 'chat',
          action: 'draft',
          before: '',
          after: 'Rewritten',
        },
      },
      { action: 'documents.mira.review', editId, decision: 'accepted' },
    ])
      expect(run(state, input, outsider)).toMatchObject({
        status: 403,
        body: { error: 'Document is read-only' },
      });
  });

  it('lets a participant who became read-only clear their own Mira request', () => {
    const requestId = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
    const consenting: RoomServiceState = {
      ...admitted(),
      miraPrivate: {
        choices: {
          [account]: {
            choice: 'continue',
            version: MIRA_PRIVATE_NOTICE_VERSION,
            meetingId,
            accountId: account,
            recordedAt: 1,
            revision: 1,
          },
        },
        sessions: {},
      },
    };
    const working = run(consenting, {
      action: 'documents.mira.presence',
      requestId,
      consentRevision: 1,
      presence: { activeTabId: 'primary', source: 'chat', status: 'editing' },
    });
    expect(working.status).toBeUndefined();
    expect(readRoomDocuments(working.state.documents, now).mira?.askedBy).toBe(
      account
    );
    const cleared = run(asViewer(working.state), {
      action: 'documents.mira.presence',
      requestId,
      presence: null,
    });
    expect(cleared.status).toBeUndefined();
    expect(readRoomDocuments(cleared.state.documents, now).mira).toBeNull();
  });
});
