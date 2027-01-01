import {
  type NextRequest,
  NextResponse,
} from '@tuturuuu/start-bridge/next/server';
import { tuturuuu } from 'tuturuuu';
import { attachmentHeaders, withStorageAccess } from '@/lib/storage-access';

async function handleGET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path } = await params;

    if (!path || path.length === 0) {
      return NextResponse.json({ error: 'Missing file path' }, { status: 400 });
    }

    const filePath = path.join('/');
    const blob = await tuturuuu.storage.download(filePath);

    // Stored files are user content: always a download, never a page.
    return new NextResponse(blob, {
      headers: attachmentHeaders(filePath, blob.type),
    });
  } catch (error) {
    console.error('Error downloading file:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Failed to download file',
      },
      { status: 500 }
    );
  }
}

export const GET = withStorageAccess(handleGET);
