import { miraAttendeeCommand } from '@tuturuuu/realtime/meet';
import { streamAssistantResponse } from '../../../../../features/call/server/assistant-stream';
import { createAssistantTiming } from '../../../../../features/call/server/assistant-timing';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { requireMeetAiDataConsent } from '../../../../../features/call/server/ai-data-consent';
import {
  callRoomService,
  meetCallRoomRoute,
  type MeetCallRouteAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { meetAiGateEnv } from '../../../../../features/meeting-ai/server/workspace-gate';
import { isMeetMiraSearchEnabled } from '../../../../../features/call/server/mira-search-flag';
import { isScenarioAssistantAccess } from '../../../../../features/call/server/scenario-assistant';
import { z } from 'zod';

const timezone = z
  .string()
  .max(100)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  });

/**
 * The locale cookie (`LOCALE_COOKIE_NAME` in `@tuturuuu/satellite/constants`).
 * Named here so this handler stays free of the i18n routing that module loads.
 */
const LOCALE_COOKIE_NAME = 'NEXT_LOCALE';

/** The requester's UI locale from the locale cookie, when it is one Meet ships. */
function requesterLocale(request: Request) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [name, value] = part.trim().split('=');
    if (name === LOCALE_COOKIE_NAME && (value === 'en' || value === 'vi'))
      return value;
  }
  return undefined;
}

/**
 * Room chat @mira. Generation requires room Mira authority (eligible account,
 * attested meeting workspace) and the all-participant Continue fence.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ meetingId: string }> }
) {
  const timing = createAssistantTiming('room');
  const admittedStarted = performance.now();
  const { meetingId } = await params;
  return streamAssistantResponse(request, async (stream) => {
    const run = async (access: MeetCallRouteAccess) => {
      timing.record('admission', performance.now() - admittedStarted);
      const body = await request.json().catch(() => null);
      const control = miraAttendeeCommand.safeParse(body);
      if (access.guest && (control.success || body?.attendee !== true))
        throw new MeetCallAccessError(401, 'Sign in to join');
      if (control.success || body?.attendee === true) {
        const env = (await meetAiGateEnv()) as {
          MEET_MIRA_ATTENDEE_ENABLED?: string;
        };
        if (env?.MEET_MIRA_ATTENDEE_ENABLED !== 'true')
          throw new MeetCallAccessError(
            403,
            'Mira attendee is unavailable',
            'MIRA_DEPLOYMENT_DISABLED'
          );
        if (control.success) return callRoomService(access, control.data);
      }
      const input = z
        .object({
          messageId: z.string().min(1).max(200),
          timezone: timezone.default('UTC'),
          workspaceId: z.uuid().optional(),
          attendee: z.literal(true).optional(),
          proactive: z.literal(true).optional(),
          /** The requester's own "Search the web" choice for this question. */
          search: z.literal(true).optional(),
        })
        .strict()
        .safeParse(body);
      if (
        !input.success ||
        (input.data.proactive && input.data.attendee) ||
        (input.data.search && (input.data.proactive || input.data.attendee))
      )
        throw new MeetCallAccessError(400, 'Invalid message');
      if (input.data.proactive) {
        const env = (await meetAiGateEnv()) as {
          MEET_MIRA_PROACTIVE_DISABLED?: string;
        };
        // Any set value other than false/0 stops proactive answers.
        const off = env?.MEET_MIRA_PROACTIVE_DISABLED?.trim().toLowerCase();
        if (off && off !== 'false' && off !== '0')
          throw new MeetCallAccessError(
            403,
            'Proactive Mira is unavailable',
            'MIRA_PROACTIVE_DISABLED'
          );
      }
      // The generation module loads while consent is checked.
      const generation =
        import('@tuturuuu/meet-core/features/call/server/assistant-generation');
      generation.catch(() => undefined);
      await timing.measure('data_consent', () =>
        requireMeetAiDataConsent(request, access.user.id)
      );
      const { generateMeetAssistant } = await generation;
      const { search: searchRequested, ...ask } = input.data;
      return generateMeetAssistant(access, {
        ...ask,
        ...(searchRequested
          ? {
              search:
                isMeetMiraSearchEnabled() && !isScenarioAssistantAccess(access)
                  ? ('requested' as const)
                  : ('off' as const),
            }
          : {}),
        timing,
        stream,
        signal: stream?.signal ?? request.signal,
        locale: requesterLocale(request),
      });
    };
    try {
      return await meetCallRoomRoute(request, meetingId, true, run, {
        aiRefusals: true,
      });
    } finally {
      timing.finish();
    }
  });
}
