import {
  CreateMindBoardSchema,
  createMindBoard,
  listMindBoards,
} from '@tuturuuu/mind-core';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  mindRecoveryScope,
  privateMindJson,
  readBoundedJsonBody,
  withMindWorkspaceAuth,
} from '../shared';

type Params = { wsId: string };
type Context = { params: Promise<Params> };

const handleGet = withMindWorkspaceAuth<Params>(async (request, access) => {
  const scope = mindRecoveryScope(request, access);
  if (!scope) return privateMindJson({ error: 'Workspace access denied' }, 403);
  try {
    const boards = await listMindBoards(access.normalizedWsId);
    return privateMindJson({ boards, ...scope });
  } catch (error) {
    console.error('Error listing Mind boards:', error);
    return NextResponse.json(
      { error: 'Failed to list Mind boards' },
      { status: 500 }
    );
  }
});

export async function GET(request: NextRequest, context: Context) {
  await connection();
  return handleGet(request, context);
}

export const POST = withMindWorkspaceAuth<Params>(async (request, access) => {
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
    const input = CreateMindBoardSchema.parse(parsedBody.value);
    const board = await createMindBoard({
      input,
      userId: access.user.id,
      wsId: access.normalizedWsId,
    });

    return NextResponse.json({ board }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: 'Invalid Mind board payload', issues: error.issues },
        { status: 400 }
      );
    }

    console.error('Error creating Mind board:', error);
    return NextResponse.json(
      { error: 'Failed to create Mind board' },
      { status: 500 }
    );
  }
});
