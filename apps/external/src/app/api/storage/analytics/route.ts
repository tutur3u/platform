import { NextResponse } from '@tuturuuu/start-bridge/next/server';
import { tuturuuu } from 'tuturuuu';
import { withStorageAccess } from '@/lib/storage-access';

async function handleGET() {
  try {
    const analytics = await tuturuuu.storage.getAnalytics();
    return NextResponse.json(analytics);
  } catch (error) {
    console.error('Error fetching analytics:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Failed to fetch analytics',
      },
      { status: 500 }
    );
  }
}

export const GET = withStorageAccess(handleGET);
