import {
  changeMeetingProgrammingAccess,
  checkMeetingProgramming,
  createMeetingPlayground,
  ensureMeetingProgramming,
  executeMeetingPlayground,
  joinMeetingProgramming,
  readMeetingPlaygroundRun,
  readMeetingProgrammingTest,
  requestMeetingProgrammingEdit,
  setMeetingProgramming,
  testMeetingProgramming,
} from '@tuturuuu/meet-core/features/call/server/programming';
import { roomRoute } from '@tuturuuu/meet-core/features/call/server/room-service';
import { connection } from 'next/server';
import { requireMeetAiDataConsent } from '../../../../../features/call/server/ai-data-consent';
import { readPersonalChatBody } from '../../../../../features/call/server/personal-chat-body';
import {
  changeMeetingProgrammingMira,
  readMeetingProgrammingMira,
} from '../../../../../features/call/server/programming-mira';

type Context = { params: Promise<{ meetingId: string }> };
export async function GET(request: Request, { params }: Context) {
  await connection();
  const { meetingId } = await params;
  const query = new URL(request.url).searchParams;
  const test = query.get('test');
  const run = query.get('run');
  return roomRoute(request, meetingId, (access) =>
    query.has('mira')
      ? readMeetingProgrammingMira(access)
      : run
        ? readMeetingPlaygroundRun(access, run)
        : test
          ? readMeetingProgrammingTest(access, test)
          : joinMeetingProgramming(access)
  );
}
export async function PUT(request: Request, { params }: Context) {
  const { meetingId } = await params;
  return roomRoute(request, meetingId, async (access) =>
    setMeetingProgramming(access, await request.json())
  );
}
export async function POST(request: Request, { params }: Context) {
  const { meetingId } = await params;
  const query = new URL(request.url).searchParams;
  return roomRoute(
    request,
    meetingId,
    async (access) => {
      if (query.has('checkpoint')) return joinMeetingProgramming(access, true);
      if (query.has('mira')) {
        const input = await readPersonalChatBody(request);
        // Analyze sends the selected code to Gemini (chat or Live).
        if ((input as { action?: unknown } | null)?.action === 'analyze')
          await requireMeetAiDataConsent(request, access.user.id);
        return changeMeetingProgrammingMira(access, input);
      }
      const body = await request.json().catch(() => ({}));
      if (query.has('access'))
        return changeMeetingProgrammingAccess(access, body);
      if (query.has('request'))
        return requestMeetingProgrammingEdit(access, body);
      return query.has('ensure')
        ? ensureMeetingProgramming(access, body)
        : query.has('create')
          ? createMeetingPlayground(access, body)
          : query.has('check')
            ? checkMeetingProgramming(access, body)
            : query.has('run')
              ? executeMeetingPlayground(access, body)
              : testMeetingProgramming(access, body);
    },
    // Only Mira actions answer with an AI refusal; a playground, checkpoint
    // or Run refusal keeps its own code, so the workbench can name the check.
    !query.has('checkpoint') && query.has('mira')
      ? { aiRefusals: true }
      : undefined
  );
}
