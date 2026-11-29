import { guardApiProxyBody } from '@tuturuuu/utils/api-proxy-body';
import { connection, type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  meetShortLinkErrorResponse,
  resolveMeetShortLinkContext,
} from '@/lib/meet-short-links/request-context';
import {
  canManageMeetShortLinks,
  createVanityMeetShortLink,
  ensureGeneratedMeetShortLink,
  listMeetShortLinks,
} from '@/lib/meet-short-links/service';

type Params = { params: Promise<{ wsId: string; meetingId: string }> };
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const MAX_SHORT_LINK_BODY_BYTES = 4096;

const CreateBody = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('generated'), prefixed: z.boolean().optional() })
    .strict(),
  z
    .object({
      kind: z.literal('vanity'),
      slug: z.string().max(64),
      prefixed: z.boolean().optional(),
    })
    .strict(),
]);

export async function GET(request: NextRequest, { params }: Params) {
  await connection();
  const resolved = await resolveMeetShortLinkContext(request, params);
  if (!resolved.ok) return resolved.response;
  try {
    return NextResponse.json(
      await listMeetShortLinks(resolved.ctx, {
        callView: request.nextUrl.searchParams.get('view') === 'call',
      }),
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return meetShortLinkErrorResponse(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const resolved = await resolveMeetShortLinkContext(request, params);
  if (!resolved.ok) return resolved.response;
  if (!canManageMeetShortLinks(resolved.ctx))
    return NextResponse.json(
      { error: 'forbidden', code: 'forbidden' },
      { headers: NO_STORE_HEADERS, status: 403 }
    );
  const oversized = await guardApiProxyBody(request, MAX_SHORT_LINK_BODY_BYTES);
  if (oversized) return oversized;
  const body = CreateBody.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return NextResponse.json(
      { error: 'invalid_request' },
      { headers: NO_STORE_HEADERS, status: 400 }
    );
  try {
    const link =
      body.data.kind === 'generated'
        ? await ensureGeneratedMeetShortLink(resolved.ctx, {
            prefixed: body.data.prefixed,
          })
        : await createVanityMeetShortLink(resolved.ctx, {
            slug: body.data.slug,
            prefixed: body.data.prefixed,
          });
    return NextResponse.json({ link }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return meetShortLinkErrorResponse(error);
  }
}
