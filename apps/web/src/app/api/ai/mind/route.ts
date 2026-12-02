import { withWebAiProviderPolicy } from '@/lib/web-identity-abuse-guard';
import { createPOST } from '@tuturuuu/ai/mind/route';
import {
  applyMindAiPatch,
  createMindAiPatch,
  ensureMindAiThread,
  getMindBoardSnapshot,
  listMindBoards,
  persistMindAiMessage,
  searchMindNodes,
} from '@tuturuuu/mind-core';
import { requireMindAccess } from '@tuturuuu/mind-core/access';
import { readBoundedText } from '@tuturuuu/utils/app-switch-rum-ingest';
import { MAX_PAYLOAD_SIZE } from '@tuturuuu/utils/constants';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';

const bodySchema = z.looseObject({ model: z.string().optional() });

export const POST = withSessionAuth(
  async (request, auth) => {
    const body = await readBoundedText(request, MAX_PAYLOAD_SIZE, 10_000);
    if (!body.ok) {
      const error = {
        400: 'Invalid Mind AI payload',
        408: 'Mind AI request timed out',
        413: 'Mind AI payload exceeds the size limit',
      }[body.status];
      return NextResponse.json({ error }, { status: body.status });
    }

    const parsed = bodySchema.safeParse(
      await new Response(body.text).json().catch(() => null)
    );
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid Mind AI payload', issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const dispatch = createPOST({
      applyPatch: applyMindAiPatch,
      createPatch: createMindAiPatch,
      ensureThread: ensureMindAiThread,
      getSnapshot: getMindBoardSnapshot,
      listBoards: listMindBoards,
      persistMessage: persistMindAiMessage,
      resolveAuth: async () => ({ ...auth, ok: true }),
      resolveAccess: async ({ request, wsId }) => {
        const access = await requireMindAccess({
          context: auth,
          request,
          wsId,
        });
        return access.ok ? { ok: true, wsId: access.normalizedWsId } : access;
      },
      searchNodes: searchMindNodes,
    });

    const headers = new Headers(request.headers);
    headers.delete('content-length');
    const response = await withWebAiProviderPolicy(dispatch)(
      new NextRequest(request.url, {
        body: JSON.stringify(parsed.data),
        headers,
        method: request.method,
        signal: request.signal,
      })
    );
    return new NextResponse(response.body, response);
  },
  {
    allowAppSessionAuth: { targetApp: ['mind', 'worlds'] },
    maxPayloadSize: MAX_PAYLOAD_SIZE,
  }
);
