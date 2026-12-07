import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(__dirname, '../..');
const root = join(src, '../../..');

it.each([
  'app/api/v1/workspaces/[wsId]/meetings/[meetingId]/costs/route.ts',
  'app/api/v1/workspaces/[wsId]/meetings/[meetingId]/realtime-token/route.ts',
  'lib/integrations/upskii/live-class-meet.ts',
  'lib/meet/realtime-token.ts',
  // The meeting review route reaches meet-realtime through this room policy.
  'packages/meet-core/src/features/meeting-ai/server/room-access.ts',
])('%s names the Meet service to meet-realtime', (file) => {
  const base = file.startsWith('packages/') ? root : src;
  const source = readFileSync(join(base, file), 'utf8');
  expect(source).toMatch(
    /meetRealtimeServiceHeaders\(|'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT/
  );
});
