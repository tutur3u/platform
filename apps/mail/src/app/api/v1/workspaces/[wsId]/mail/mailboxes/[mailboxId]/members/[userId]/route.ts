import { type NextRequest, NextResponse } from 'next/server';
import { removeMailboxMember } from '@/lib/mail/repository';
import { withMailContext } from '@/lib/mail/route-utils';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  if (!UUID_PATTERN.test(mailboxId) || !UUID_PATTERN.test(userId)) {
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
