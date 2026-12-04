import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
  MEET_REALTIME_SERVICE_USER_AGENT,
  meetRealtimeServiceHeaders,
} from './realtime-service-headers';

const src = join(__dirname, '../../..');

it('names the service on every meet-realtime call', () => {
  expect(meetRealtimeServiceHeaders('t')).toEqual({
    Authorization: 'Bearer t',
    'Content-Type': 'application/json',
    'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT,
  });
  expect(MEET_REALTIME_SERVICE_USER_AGENT).toMatch(/^TuturuuuMeetService\//);
});

it.each([
  'features/call/server/room-service.ts',
  'features/call/lib/guest-admission.ts',
  'features/meeting-ai/server/room-access.ts',
  'cloudflare/live/room.ts',
  'routes/api/meet-call/[meetingId]/token/route.ts',
])('%s sends the service identity to meet-realtime', (file) => {
  const source = readFileSync(join(src, file), 'utf8');
  expect(source).toContain('headers: meetRealtimeServiceHeaders(');
  expect(source).not.toMatch(/Authorization: `Bearer \$\{/);
});

it.each([
  'features/call/server/attendance.ts',
  'features/call/server/attendance-erasure.ts',
  'routes/api/meet-call/[meetingId]/class-timer/route.ts',
])('%s names the service on its bodyless meet-realtime call', (file) => {
  const source = readFileSync(join(src, file), 'utf8');
  expect(source).toContain("'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT");
});
