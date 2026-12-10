import {
  getWorkspaceWhiteboard,
  updateWorkspaceWhiteboard,
} from '@tuturuuu/internal-api/whiteboards';
import { toast } from '@tuturuuu/ui/sonner';
import {
  parseStoredWhiteboardSnapshot,
  type WhiteboardAssets,
  type WhiteboardPersistence,
} from '@tuturuuu/whiteboard';
import { optimizeWhiteboardImageUpload } from './image-upload';

interface BoardRef {
  wsId: string;
  boardId: string;
}

type FetchLike = typeof fetch;

const boardUrl = ({ wsId, boardId }: BoardRef) =>
  `/api/v1/workspaces/${wsId}/whiteboards/${boardId}`;

/** Stores the board snapshot through the workspace whiteboards API. */
export function createWorkspaceWhiteboardPersistence(
  board: BoardRef,
  fetchImpl: FetchLike = (...args) => fetch(...args)
): WhiteboardPersistence & Required<Pick<WhiteboardPersistence, 'load'>> {
  return {
    async load(signal) {
      const whiteboard = await getWorkspaceWhiteboard(
        board.wsId,
        board.boardId,
        { fetch: fetchImpl, signal }
      );
      return {
        snapshot: parseStoredWhiteboardSnapshot(whiteboard.snapshot),
        revision: whiteboard.updated_at,
      };
    },
    async rename(title, base) {
      const row = await updateWorkspaceWhiteboard(
        board.wsId,
        board.boardId,
        {
          title,
          expected_updated_at: base.revision ?? undefined,
        },
        { fetch: fetchImpl, signal: base.signal }
      );
      return { revision: row.updated_at };
    },
    async save(snapshot, base) {
      const signal = base?.signal;
      const row = await updateWorkspaceWhiteboard(
        board.wsId,
        board.boardId,
        {
          snapshot,
          expected_updated_at: base?.revision ?? undefined,
        },
        { fetch: fetchImpl, signal }
      );
      return { revision: row.updated_at };
    },
  };
}

/** Uploads board images to workspace storage and resolves signed read urls. */
export function createWorkspaceWhiteboardAssets(
  board: BoardRef,
  fetchImpl: FetchLike = (...args) => fetch(...args)
): WhiteboardAssets {
  const imageUrl = `${boardUrl(board)}/image-url`;

  return {
    async upload(file, signal) {
      try {
        const optimizedFile = await optimizeWhiteboardImageUpload(file);
        const uploadUrlResponse = await fetchImpl(imageUrl, {
          method: 'POST',
          signal,
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({ filename: optimizedFile.name }),
        });

        if (!uploadUrlResponse.ok) {
          const error = await uploadUrlResponse.json().catch(() => null);
          console.error('Failed to generate whiteboard upload URL:', error);
          toast.error('Failed to upload image');
          throw new Error(error?.error || 'Failed to generate upload URL');
        }

        const uploadData = (await uploadUrlResponse.json()) as {
          signedUrl?: string;
          token?: string;
          path?: string;
        };

        if (!uploadData.signedUrl || !uploadData.path || !uploadData.token) {
          toast.error('Failed to upload image');
          throw new Error('Missing upload URL');
        }

        const { uploadToStorageUrl } = await import('@/lib/api-fetch');
        await uploadToStorageUrl(
          uploadData.signedUrl,
          optimizedFile,
          uploadData.token,
          signal
        );

        return uploadData.path;
      } catch (error) {
        if (signal?.aborted) throw error;
        console.error('Error in handleGenerateIdForFile:', error);
        toast.error('Failed to process image');
        throw error;
      }
    },
    async resolveUrl(fileId, signal) {
      const response = await fetchImpl(
        `${imageUrl}?path=${encodeURIComponent(fileId)}`,
        { cache: 'no-store', signal }
      );

      if (!response.ok) {
        const error = await response.json().catch(() => null);
        console.error('Failed to create signed URL for file:', fileId, error);
        return null;
      }

      const data = (await response.json()) as { signedUrl?: string };
      return data.signedUrl ?? null;
    },
  };
}
