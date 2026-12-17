import { type NextRequest, NextResponse } from 'next/server';
import { listMailboxMemberCandidates } from '@/lib/mail/repository';
import { withMailContext } from '@/lib/mail/route-utils';

type RouteParams = {
  mailboxId: string;
  wsId: string;
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<RouteParams> }
) {
  const { mailboxId, wsId } = await params;
  const query = request.nextUrl.searchParams.get('q');

  return withMailContext(request, wsId, async (ctx) => {
    const candidates = await listMailboxMemberCandidates({
      ctx,
      mailboxId,
      query,
    });

    if (!candidates) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    return NextResponse.json({ candidates });
  });
}
