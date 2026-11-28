import { applyMindAiPatch } from '@tuturuuu/mind-core';
import { NextResponse } from 'next/server';
import { isMindGuid, withMindWorkspaceAuth } from '../../../../shared';

type Params = { patchId: string; wsId: string };

export const POST = withMindWorkspaceAuth<Params>(
  async (_request, access, { patchId }) => {
    if (!isMindGuid(patchId)) {
      return NextResponse.json(
        { error: 'Invalid Mind patch identifier' },
        { status: 400 }
      );
    }

    try {
      const patch = await applyMindAiPatch({
        patchId,
        userId: access.user.id,
        wsId: access.normalizedWsId,
      });
      if (!patch) {
        return NextResponse.json(
          { error: 'Mind patch not found' },
          { status: 404 }
        );
      }

      return NextResponse.json({ patch });
    } catch (error) {
      if (error instanceof Error && error.message === 'Mind patch not found') {
        return NextResponse.json(
          { error: 'Mind patch not found' },
          { status: 404 }
        );
      }

      console.error('Error applying Mind AI patch:', error);
      return NextResponse.json(
        { error: 'Failed to apply Mind AI patch' },
        { status: 500 }
      );
    }
  }
);
