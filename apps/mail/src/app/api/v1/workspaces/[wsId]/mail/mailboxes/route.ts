import { type NextRequest, NextResponse } from 'next/server';
import { createSharedMailbox } from '@/lib/mail/repository';
import { listExistingMailboxes } from '@/lib/mail/repository/existing-mailboxes';
import { parseJsonBody, withMailContext } from '@/lib/mail/route-utils';
import { createSharedMailboxPayloadSchema } from '@/lib/mail/schemas';

type RouteParams = {
  wsId: string;
};

/** Lists the caller's mailboxes. Unlike bootstrap, it never sets one up. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { wsId } = await params;
  return withMailContext(
    request,
    wsId,
    async (ctx) => NextResponse.json(await listExistingMailboxes(ctx)),
    { boundedRead: true }
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { wsId } = await params;
  return withMailContext(request, wsId, async (ctx) => {
    const body = await parseJsonBody(request, createSharedMailboxPayloadSchema);
    if (!body.ok) return body.response;

    const result = await createSharedMailbox({
      ctx,
      payload: body.data,
    });

    if (!result.ok) {
      return NextResponse.json(
        { code: result.code, error: result.error },
        { status: result.status }
      );
    }

    return NextResponse.json(
      { auditId: result.auditId, mailbox: result.mailbox },
      { status: 201 }
    );
  });
}
