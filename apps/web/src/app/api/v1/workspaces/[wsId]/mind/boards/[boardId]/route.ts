import {
  archiveMindBoard,
  getMindBoardSnapshot,
  UpdateMindBoardSchema,
  updateMindBoard,
} from '@tuturuuu/mind-core';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  isMindGuid,
  privateMindJson,
  readBoundedJsonBody,
  withMindWorkspaceAuth,
} from '../../shared';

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
      const snapshot = await getMindBoardSnapshot(
        access.normalizedWsId,
        boardId
      );
      if (!snapshot) {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      return privateMindJson(snapshot);
    } catch (error) {
      console.error('Error loading Mind board:', error);
      return NextResponse.json(
        { error: 'Failed to load Mind board' },
        { status: 500 }
      );
    }
  }
);

export async function GET(request: NextRequest, context: Context) {
  await connection();
  return handleGet(request, context);
}

export const PATCH = withMindWorkspaceAuth<Params>(
  async (request, access, { boardId }) => {
    if (!isMindGuid(boardId)) {
      return NextResponse.json(
        { error: 'Invalid Mind board identifier' },
        { status: 400 }
      );
    }

    const parsedBody = await readBoundedJsonBody(request);
    if (!parsedBody.ok) {
      return NextResponse.json(
        {
          error:
            parsedBody.status === 413
              ? parsedBody.error
              : 'Invalid Mind board payload',
        },
        { status: parsedBody.status }
      );
    }

    try {
      const input = UpdateMindBoardSchema.parse(parsedBody.value);
      const board = await updateMindBoard({
        boardId,
        input,
        wsId: access.normalizedWsId,
      });
      if (!board) {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      return NextResponse.json({ board });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return NextResponse.json(
          { error: 'Invalid Mind board payload', issues: error.issues },
          { status: 400 }
        );
      }

      console.error('Error updating Mind board:', error);
      return NextResponse.json(
        { error: 'Failed to update Mind board' },
        { status: 500 }
      );
    }
  }
);

export const DELETE = withMindWorkspaceAuth<Params>(
  async (_request, access, { boardId }) => {
    if (!isMindGuid(boardId)) {
      return NextResponse.json(
        { error: 'Invalid Mind board identifier' },
        { status: 400 }
      );
    }

    try {
      const board = await archiveMindBoard(access.normalizedWsId, boardId);
      if (!board) {
        return NextResponse.json(
          { error: 'Mind board not found' },
          { status: 404 }
        );
      }

      return NextResponse.json({ board });
    } catch (error) {
      console.error('Error deleting Mind board:', error);
      return NextResponse.json(
        { error: 'Failed to delete Mind board' },
        { status: 500 }
      );
    }
  }
);
