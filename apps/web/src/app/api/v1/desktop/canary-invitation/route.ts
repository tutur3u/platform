import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import {
  acceptCanaryInvitation,
  isCanaryAccessOn,
  leaveCanaryInvitation,
} from '@/lib/desktop/canary-invitation';
import { isSameOriginMutation } from '@/lib/email-appeals/http';

const Answer = z.strictObject({
  action: z.enum(['accept', 'leave']),
  id: z.uuid(),
});

const reply = (status: number, body: unknown) =>
  NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });

/** The invited person's own answer, from our own page only. */
export const POST = withSessionAuth(
  async (request, { user }) => {
    if (!isSameOriginMutation(request))
      return reply(403, { error: 'Forbidden' });
    const answer = Answer.safeParse(await request.json().catch(() => null));
    if (!answer.success) return reply(400, { error: 'Invalid request' });
    const { action, id } = answer.data;
    try {
      if (action === 'leave') {
        await leaveCanaryInvitation(user.id, id);
        return reply(200, { outcome: 'left' });
      }
      if (!isCanaryAccessOn()) return reply(404, { error: 'Not found' });
      return (await acceptCanaryInvitation(user.id, id))
        ? reply(200, { outcome: 'accepted' })
        : reply(409, { error: 'Invitation unavailable' });
    } catch {
      console.error('Canary invitation answer could not be saved');
      return reply(503, { error: 'Try again later' });
    }
  },
  { maxPayloadSize: 1024, rateLimit: { windowMs: 60_000, maxRequests: 20 } }
);
