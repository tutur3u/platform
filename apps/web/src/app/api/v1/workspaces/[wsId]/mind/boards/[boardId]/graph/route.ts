import {
  getMindBoardGraphSnapshot,
  SaveMindGraphSchema,
  saveMindGraph,
} from '@tuturuuu/mind-core';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  isMindGuid,
  MAX_MIND_GRAPH_JSON_LIMIT,
  mindRecoveryScope,
  privateMindJson,
  readBoundedJsonBody,
  withMindWorkspaceAuth,
} from '../../../shared';

type Params = { boardId: string; wsId: string };
type Context = { params: Promise<Params> };

const handleGet = withMindWorkspaceAuth<Params>(
  async (request, access, { boardId }) => {
    if (!isMindGuid(boardId)) {
      return NextResponse.json(
        { error: 'Invalid Mind board identifier' },
        { status: 400 }
      );
    }

    const scope = mindRecoveryScope(request, access);
    if (!scope)
      return privateMindJson({ error: 'Workspace access denied' }, 403);
    try {
      const snapshot = await getMindBoardGraphSnapshot(
        access.normalizedWsId,
        boardId
      );
      if (!snapshot) {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      return privateMindJson({ ...snapshot, ...scope });
    } catch (error) {
      console.error('Error loading Mind graph snapshot:', error);
      return NextResponse.json(
        { error: 'Failed to load Mind graph snapshot' },
        { status: 500 }
      );
    }
  }
);

export async function GET(request: NextRequest, context: Context) {
  await connection();
  return handleGet(request, context);
}

export const PUT = withMindWorkspaceAuth<Params>(
  async (request, access, { boardId }) => {
    if (!isMindGuid(boardId)) {
      return NextResponse.json(
        { error: 'Invalid Mind board identifier' },
        { status: 400 }
      );
    }

    const parsedBody = await readBoundedJsonBody(
      request,
      MAX_MIND_GRAPH_JSON_LIMIT
    );
    if (!parsedBody.ok) {
      return NextResponse.json(
        {
          error:
            parsedBody.status === 413
              ? parsedBody.error
              : 'Invalid Mind graph payload',
        },
        { status: parsedBody.status }
      );
    }

    try {
      const input = SaveMindGraphSchema.parse(parsedBody.value);
      const snapshot = await saveMindGraph({
        boardId,
        input,
        wsId: access.normalizedWsId,
      });
      if (!snapshot) {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      return NextResponse.json(snapshot);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { error: 'Invalid Mind graph payload', issues: error.issues },
          { status: 400 }
        );
      }

      if (error instanceof Error && error.message === 'Mind board not found') {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      console.error('Error saving Mind graph:', error);
      return NextResponse.json(
        { error: 'Failed to save Mind graph' },
        { status: 500 }
      );
    }
  },
  { maxPayloadSize: MAX_MIND_GRAPH_JSON_LIMIT }
);
