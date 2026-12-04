import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const src = join(__dirname, '../..');

it.each([
  'app/api/v1/workspaces/[wsId]/meetings/[meetingId]/costs/route.ts',
  'app/api/v1/workspaces/[wsId]/meetings/[meetingId]/realtime-token/route.ts',
  'app/api/v1/workspaces/[wsId]/meetings/[meetingId]/review/route.ts',
  'lib/integrations/upskii/live-class-meet.ts',
  'lib/meet/realtime-token.ts',
])('%s names the Meet service to meet-realtime', (file) => {
  const source = readFileSync(join(src, file), 'utf8');
  expect(source).toMatch(
    /meetRealtimeServiceHeaders\(|'User-Agent': MEET_REALTIME_SERVICE_USER_AGENT/
  );
});
