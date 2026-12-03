import { expect, it } from 'vitest';
import {
  admitOrHold,
  createMeetRoomSnapshot,
  meetPresenceMessage,
  releaseParticipant,
} from './index';
import { decideRoomAdmission } from './room-admission';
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
  [
    'an event participant carrying the claim',
    { ...eventAttendee, workspaceMember: true as const },
    false,
  ],
  // Service calls use this scope as authority; it never marks a socket member.
  [
    'a socket holding only the service member scope',
    { ...attendee, scopes: [...attendee.scopes, 'meet:workspace-member'] },
    false,
  ],
])('records %s from the signed scope', (_, token, member) => {
  const state = join(token);
  expect(state.presence[token.userId]).toBeDefined();
  expect(isPresentWorkspaceMember(state, token.userId)).toBe(member);
});

it('never records an anonymous guest, whatever scopes it holds', () => {
  const state = join(memberAttendee);
  expect(
    recordWorkspaceMember(state, { ...memberAttendee, guest: true as const })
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

it('does not carry a stale record through a waiting-room admission', () => {
  // A member's device left; the same device returns through the lobby.
  const left = releaseParticipant(
    join(memberAttendee),
    memberAttendee.userId,
    'room',
    now
  ).state;
  expect(left.workspaceMembers?.[memberAttendee.userId]).toBe(true);
  // Forget the earlier admission so the device waits for a decision.
  const waiting = admitOrHold(
    { ...left, approved: {} },
    { ...attendee, admission: 'lobby' as const },
    now
  ).state;
  expect(waiting.waiting[attendee.userId]).toBeDefined();
  const admitted = decideRoomAdmission(
    waiting,
    { type: 'admission.decide', userId: attendee.userId, admit: true },
    host,
    now
  ).state;
  expect(admitted.presence[attendee.userId]).toBeDefined();
  expect(isPresentWorkspaceMember(admitted, attendee.userId)).toBe(false);
});
