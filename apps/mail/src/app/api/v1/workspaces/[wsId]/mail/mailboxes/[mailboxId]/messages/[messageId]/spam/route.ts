import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { parseJsonBody, withMailContext } from '@/lib/mail/route-utils';
import { applySpamFeedback } from '@/lib/mail/spam/feedback';

type RouteParams = {
  mailboxId: string;
  messageId: string;
  wsId: string;
};

const spamFeedbackSchema = z.strictObject({
  verdict: z.enum(['spam', 'not_spam']),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { mailboxId, messageId, wsId } = await params;
  const body = await parseJsonBody(request, spamFeedbackSchema);
  if (!body.ok) return body.response;

  return withMailContext(request, wsId, async (ctx) => {
    const result = await applySpamFeedback({
      ctx,
      mailboxId,
      messageId,
      verdict: body.data.verdict,
    });
    if (result.status === 'forbidden')
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (result.status === 'not_found')
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    if (result.status === 'not_inbound')
      return NextResponse.json(
        { error: 'Only received mail can be reported' },
        { status: 400 }
      );
    if (result.status === 'thread_too_long')
      return NextResponse.json(
        { error: 'This conversation is too long to move at once' },
        { status: 409 }
      );
    return NextResponse.json({
      moved: result.moved,
      ruleSaved: result.ruleSaved,
      verdict: body.data.verdict,
    });
  });
}
