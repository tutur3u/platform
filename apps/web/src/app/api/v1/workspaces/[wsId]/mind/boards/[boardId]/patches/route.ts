import { listMindAiPatches } from '@tuturuuu/mind-core';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import {
  isMindGuid,
  privateMindJson,
  withMindWorkspaceAuth,
} from '../../../shared';

type Params = { boardId: string; wsId: string };
type Context = { params: Promise<Params> };

const handleGet = withMindWorkspaceAuth<Params>(
  async (_request, access, { boardId }) => {
    if (!isMindGuid(boardId)) {
      return NextResponse.json(
        { error: 'Invalid Mind board identifier' },
        { status: 400 }
      );
    }

    try {
      const patches = await listMindAiPatches({
        boardId,
        wsId: access.normalizedWsId,
      });

      return privateMindJson({ patches });
    } catch (error) {
      console.error('Error loading Mind AI patches:', error);
      return NextResponse.json(
        { error: 'Failed to load Mind AI patches' },
        { status: 500 }
      );
    }
  }
);

export async function GET(request: NextRequest, context: Context) {
  await connection();
  return handleGet(request, context);
}
