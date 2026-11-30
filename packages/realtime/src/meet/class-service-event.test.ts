import { expect, it } from 'vitest';
import { applyMeetClassService } from './class-service';
import { createMeetRoomSnapshot } from './room';
import type { MeetServiceClaims } from './service-credential';

const NOW = '2026-11-30T12:00:00.000Z';
const ACTOR = '4b320da6-6c8a-43fe-b1bf-09fbe77303f9';
const features = { attendance: true, timer: true };
const eventRoom = {
  ...createMeetRoomSnapshot(),
  eventRoom: { roomId: 'event', checkedUntil: Date.parse(NOW) + 60_000 },
};
const timer = (extra: Partial<MeetServiceClaims> = {}): MeetServiceClaims => ({
  aud: 'meet-service',
  purpose: 'class-timer',
  roomId: 'workspace:event',
  exp: Math.floor(Date.parse(NOW) / 1000) + 60,
  action: 'start',
  durationMs: 60_000,
  actorUserId: ACTOR,
  ...extra,
});

it('lets an event co-host the Meet API verified start the class timer', () => {
  const started = applyMeetClassService(
    eventRoom,
    timer({ actorRole: 'cohost' }),
    features,
    NOW
  );
  expect(started.status ?? 200).toBe(200);
  expect(started.snapshot.classTimer).toMatchObject({ status: 'running' });
});

it('refuses an event attendee who is not a co-host', () => {
  const refused = applyMeetClassService(eventRoom, timer(), features, NOW);
  expect(refused.status).toBe(403);
  expect(refused.snapshot.classTimer ?? null).toBeNull();
});

it('keeps every other class service closed in event rooms', () => {
  for (const purpose of [
    'attendance-ledger',
    'attendance-index',
    'attendance-erase',
    'self-outbox',
  ] as const) {
    const refused = applyMeetClassService(
      eventRoom,
      {
        aud: 'meet-service',
        purpose,
        roomId: 'workspace:event',
        exp: Math.floor(Date.parse(NOW) / 1000) + 60,
        actorUserId: ACTOR,
        actorRole: 'host',
      },
      features,
      NOW
    );
    expect(refused.status).toBe(403);
    expect(refused.persist).toBe(false);
  }
});
