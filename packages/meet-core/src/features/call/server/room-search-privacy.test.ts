import { describe, expect, it } from 'vitest';
import { encodeRoomCode } from '../lib/room-code';
import { roomSearchPrivacy } from './room-search-privacy';

const meetingId = '3f2b6c1e-8a4d-4b7e-9c0f-1a2b3c4d5e6f';

describe('roomSearchPrivacy', () => {
  it('turns Search off when room chat, room, workspace or project names are unavailable', () => {
    const all = {
      searchNames: ['Lê Minh'],
      workspaceNames: ['Acme'],
      projects: [],
      searchChat: [],
    };
    expect(roomSearchPrivacy(meetingId, all)).toBeDefined();
    for (const missing of Object.keys(all))
      expect(
        roomSearchPrivacy(meetingId, { ...all, [missing]: undefined })
      ).toBeUndefined();
  });

  it('carries every room name, workspace name and room identifier', () => {
    const code = encodeRoomCode(meetingId);
    expect(
      roomSearchPrivacy(meetingId, {
        searchNames: ['Lê Minh', 'Guest 2'],
        workspaceNames: ['Acme Holdings', ' '],
        projects: [
          { name: 'Phoenix', ticketKey: 'PHX' },
          { name: ' ', ticketKey: null },
          { name: 'Orbit', ticketKey: 'AB' },
        ],
        searchChat: ['the shipment leaves the north dock on friday'],
      })
    ).toEqual({
      names: ['Lê Minh', 'Guest 2'],
      workspaces: ['Acme Holdings'],
      projects: ['Phoenix', 'Orbit'],
      ticketKeys: ['PHX', 'AB'],
      identifiers: [meetingId, code, `/r/${code}`],
      quoted: ['the shipment leaves the north dock on friday'],
    });
  });

  it('keeps the meeting id when the id has no room code', () => {
    expect(
      roomSearchPrivacy('not-a-uuid', {
        searchNames: [],
        workspaceNames: [],
        projects: [],
        searchChat: [],
      })?.identifiers
    ).toEqual(['not-a-uuid']);
  });
});
