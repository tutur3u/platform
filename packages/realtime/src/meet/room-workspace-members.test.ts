import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetPresenceMessage,
  releaseParticipant,
} from './index';
import {
  attendee,
  eventAttendee,
  host,
  memberAttendee,
} from './room-mira-voice.fixtures';
import {
  dropWorkspaceMember,
  isPresentWorkspaceMember,
  recordWorkspaceMember,
} from './room-workspace-members';

const now = new Date().toISOString();
const join = (token: typeof attendee) =>
  admitOrHold(
    admitOrHold(createMeetRoomSnapshot(), host, now).state,
    token,
    now
  ).state;

it.each([
  ['a full workspace member', memberAttendee, true],
  ['a workspace guest without the lobby', attendee, false],
  ['an event participant without a waiting room', eventAttendee, false],
])('records %s from the signed scope', (_, token, member) => {
  const state = join(token);
  expect(state.presence[token.userId]).toBeDefined();
  expect(isPresentWorkspaceMember(state, token.userId)).toBe(member);
});

it('never records an anonymous guest, whatever scopes it holds', () => {
  const state = join(memberAttendee);
  expect(
    recordWorkspaceMember(state, { ...memberAttendee, guest: true })
  ).toEqual({});
});

it('keeps membership out of presence broadcasts', () => {
  const state = join(memberAttendee);
  const message = JSON.stringify(meetPresenceMessage(state, 'room'));
  expect(message).not.toContain('workspaceMember');
  expect(message).not.toContain('workspace-member');
});

it('forgets a device once it leaves or is admitted from the waiting room', () => {
  const state = join(memberAttendee);
  const left = releaseParticipant(state, memberAttendee.userId, 'room', now);
  expect(isPresentWorkspaceMember(left.state, memberAttendee.userId)).toBe(
    false
  );
  // A later write prunes entries for devices no longer present.
  expect(recordWorkspaceMember(left.state, host)).toEqual({});
  expect(dropWorkspaceMember(state, memberAttendee.userId)).toEqual({});
});
