import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';

const meetingId = '00000000-0000-4000-8000-000000000001';
const hostPolicy = {
  canReadNotes: true,
  ended: false,
  lifecycleVersion: 1,
  settings: { shareNotes: false, publicLinkPreview: true },
};

export const meetingPageFixture = {
  code: encodeRoomCode(meetingId),
  guestHostPolicy: {
    ...hostPolicy,
    settings: { shareNotes: false, allowAnonymousGuests: true },
  },
  guestPolicy: { canReadNotes: false, ended: false, lifecycleVersion: 1 },
  hostPolicy,
  meetingId,
  meetingRow: {
    id: meetingId,
    name: 'Weekly sync',
    creator_id: 'host',
    ws_id: 'workspace',
    time: '2026-11-02T09:00:00Z',
    workspaces: { personal: false },
  },
};
