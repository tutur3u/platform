import {
  createWhiteboardImageUploadUrl,
  getWhiteboardImageSignedUrl,
  getWorkspaceWhiteboard,
  updateWorkspaceWhiteboard,
} from '@tuturuuu/internal-api/whiteboards';
import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import { uploadFileWithSignedUrl } from '@tuturuuu/internal-api/storage';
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

/** Stores the board snapshot through the workspace whiteboards API. */
export function createWorkspaceWhiteboardPersistence(
  board: BoardRef,
  options?: InternalApiClientOptions
): WhiteboardPersistence & Required<Pick<WhiteboardPersistence, 'load'>> {
  return {
    async load(signal) {
      const whiteboard = await getWorkspaceWhiteboard(
        board.wsId,
        board.boardId,
        { ...options, signal: signal ?? options?.signal }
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
        { ...options, signal: base.signal }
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
        { ...options, signal: signal ?? options?.signal }
      );
      return { revision: row.updated_at };
    },
  };
}

/** Uploads board images to workspace storage and resolves signed read urls. */
export function createWorkspaceWhiteboardAssets(
  board: BoardRef,
  messages: { uploadFailed: string; processFailed: string },
  options?: InternalApiClientOptions
): WhiteboardAssets {
  return {
    async upload(file, signal) {
      try {
        const optimizedFile = await optimizeWhiteboardImageUpload(file);
        const upload = await createWhiteboardImageUploadUrl(
          board.wsId,
          board.boardId,
          optimizedFile.name,
          { ...options, signal: signal ?? options?.signal }
        ).catch((error) => {
          if (signal?.aborted) throw error;
          console.error('Failed to generate whiteboard upload URL:', error);
          toast.error(messages.uploadFailed);
          throw error;
        });

        if (!upload.signedUrl || !upload.path || !upload.token) {
          toast.error(messages.uploadFailed);
          throw new Error('Missing upload URL');
        }

        const uploaded = await uploadFileWithSignedUrl(
          optimizedFile,
          {
            ...upload,
            signedUrl: upload.signedUrl,
            path: upload.path,
            fullPath: upload.fullPath ?? null,
          },
          (url, init) =>
            (options?.fetch ?? fetch)(url, {
              ...init,
              signal: signal ?? options?.signal,
            })
        );

        return uploaded.path;
      } catch (error) {
        if (signal?.aborted) throw error;
        console.error('Error uploading whiteboard image:', error);
        toast.error(messages.processFailed);
        throw error;
      }
    },
    resolveUrl(fileId, signal) {
      return getWhiteboardImageSignedUrl(board.wsId, board.boardId, fileId, {
        ...options,
        signal: signal ?? options?.signal,
      });
    },
  };
}
