import { searchMindNodes } from '@tuturuuu/mind-core';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import { isMindGuid, privateMindJson, withMindWorkspaceAuth } from '../shared';

type Params = { wsId: string };
type Context = { params: Promise<Params> };

const handleGet = withMindWorkspaceAuth<Params>(async (request, access) => {
  const { searchParams } = new URL(request.url);
  const boardId = searchParams.get('boardId') ?? undefined;
  if (boardId !== undefined && !isMindGuid(boardId)) {
    return NextResponse.json(
      { error: 'Invalid Mind board identifier' },
      { status: 400 }
    );
  }

  try {
    const nodes = await searchMindNodes({
      boardId,
      q: searchParams.get('q') ?? undefined,
      wsId: access.normalizedWsId,
    });

    return privateMindJson({ nodes });
  } catch (error) {
    console.error('Error searching Mind nodes:', error);
    return NextResponse.json(
      { error: 'Failed to search Mind nodes' },
      { status: 500 }
    );
  }
});

export async function GET(request: NextRequest, context: Context) {
  await connection();
  return handleGet(request, context);
}
