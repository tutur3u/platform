import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { removeMailboxMember } from '@/lib/mail/repository';
import { withMailContext } from '@/lib/mail/route-utils';

// Seeded accounts have ids without a UUID version, as Postgres allows.
const idsSchema = z.object({ mailboxId: z.guid(), userId: z.guid() });

type RouteParams = {
  mailboxId: string;
  userId: string;
  wsId: string;
};

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { mailboxId, userId, wsId } = await params;
  if (!idsSchema.safeParse({ mailboxId, userId }).success) {
    return NextResponse.json(
      { code: 'invalid_input', error: 'Invalid mailbox or user identifier' },
      { status: 400 }
    );
  }

  return withMailContext(request, wsId, async (ctx) => {
    const result = await removeMailboxMember({ ctx, mailboxId, userId });

    if (!result.ok) {
      return NextResponse.json(
        { code: result.code, error: result.error },
        { status: result.status }
      );
    }

    return new NextResponse(null, { status: 204 });
  });
}
