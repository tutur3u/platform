import {
  type NextRequest,
  NextResponse,
} from '@tuturuuu/start-bridge/next/server';
import { tuturuuu } from 'tuturuuu';
import { withStorageAccess } from '@/lib/storage-access';

async function handleGET(request: NextRequest) {
  try {
    const searchParams = request.nextUrl.searchParams;
    const path = searchParams.get('path') || '';
    const limit = parseInt(searchParams.get('limit') || '50', 10);

    const files = await tuturuuu.storage.list({
      path: path || undefined,
      limit,
    });

    return NextResponse.json(files);
  } catch (error) {
    console.error('Error listing files:', error);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : 'Failed to list files',
      },
      { status: 500 }
    );
  }
}

export const GET = withStorageAccess(handleGET);
