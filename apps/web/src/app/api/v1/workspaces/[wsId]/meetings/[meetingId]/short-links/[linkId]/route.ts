import { guardApiProxyBody } from '@tuturuuu/utils/api-proxy-body';
import { type NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  meetShortLinkErrorResponse,
  resolveMeetShortLinkContext,
} from '@/lib/meet-short-links/request-context';
import {
  canManageMeetShortLinks,
  deleteMeetShortLink,
  updateVanityMeetShortLink,
} from '@/lib/meet-short-links/service';

type Params = {
  params: Promise<{ wsId: string; meetingId: string; linkId: string }>;
};

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const MAX_SHORT_LINK_BODY_BYTES = 4096;

const UpdateBody = z
  .object({
    slug: z.string().max(64),
    prefixed: z.boolean().optional(),
  })
  .strict();

export async function PATCH(request: NextRequest, { params }: Params) {
  const resolved = await resolveMeetShortLinkContext(request, params);
  if (!resolved.ok) return resolved.response;
  const { linkId } = await params;
  if (!z.uuid().safeParse(linkId).success)
    return NextResponse.json(
      { error: 'invalid_request' },
      { headers: NO_STORE_HEADERS, status: 400 }
    );
  if (!canManageMeetShortLinks(resolved.ctx))
    return NextResponse.json(
      { error: 'forbidden', code: 'forbidden' },
      { headers: NO_STORE_HEADERS, status: 403 }
    );
  const oversized = await guardApiProxyBody(request, MAX_SHORT_LINK_BODY_BYTES);
  if (oversized) return oversized;
  const body = UpdateBody.safeParse(await request.json().catch(() => null));
  if (!body.success)
    return NextResponse.json(
      { error: 'invalid_request' },
      { headers: NO_STORE_HEADERS, status: 400 }
    );
  try {
    return NextResponse.json(
      {
        link: await updateVanityMeetShortLink(resolved.ctx, linkId, body.data),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return meetShortLinkErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const resolved = await resolveMeetShortLinkContext(request, params);
  if (!resolved.ok) return resolved.response;
  const { linkId } = await params;
  if (!z.uuid().safeParse(linkId).success)
    return NextResponse.json(
      { error: 'invalid_request' },
      { headers: NO_STORE_HEADERS, status: 400 }
    );
  if (!canManageMeetShortLinks(resolved.ctx))
    return NextResponse.json(
      { error: 'forbidden', code: 'forbidden' },
      { headers: NO_STORE_HEADERS, status: 403 }
    );
  try {
    await deleteMeetShortLink(resolved.ctx, linkId);
    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return meetShortLinkErrorResponse(error);
  }
}
