import type {
  BinaryFileData,
  ExcalidrawImperativeAPI,
} from '@excalidraw/excalidraw/types';
import { type MutableRefObject, useCallback, useEffect, useRef } from 'react';
import type { WhiteboardAssets } from '../adapters';
import type { ExcalidrawElement } from '../types';

function blobToDataURL(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to convert blob to data URL'));
      }
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error('Failed to read file'));
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Fetches image files the scene references but the editor does not hold yet,
 * once per file id.
 */
export function useImageFiles(
  apiRef: MutableRefObject<ExcalidrawImperativeAPI | null>,
  assets?: WhiteboardAssets
) {
  const requestedFileIdsRef = useRef<Set<string>>(new Set());

  const requests = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    requestedFileIdsRef.current.clear();
    return () => {
      controller.abort();
      requests.current = null;
    };
  }, [assets]);

  const loadImageFile = useCallback(
    async (fileId: string) => {
      const api = apiRef.current;
      const signal = requests.current?.signal;
      if (!api || !assets || !signal) return;

      if (requestedFileIdsRef.current.has(fileId)) return;
      requestedFileIdsRef.current.add(fileId);

      try {
        const url = await assets.resolveUrl(fileId, signal);
        if (!url || signal.aborted) return;

        const imageResponse = await fetch(url, { cache: 'no-store', signal });
        if (!imageResponse.ok) {
          console.error(
            'Failed to fetch image from signed URL:',
            fileId,
            imageResponse.statusText
          );
          return;
        }

        const blob = await imageResponse.blob();
        const dataURL = await blobToDataURL(blob);
        if (signal.aborted) return;
        const now = Date.now();

        api.addFiles([
          {
            id: fileId as BinaryFileData['id'],
            mimeType: (blob.type || 'image/png') as BinaryFileData['mimeType'],
            dataURL: dataURL as BinaryFileData['dataURL'],
            created: now,
            lastRetrieved: now,
          },
        ]);
      } catch (error) {
        if (signal.aborted) return;
        console.error(
          'Error loading image file for Excalidraw:',
          fileId,
          error
        );
      }
    },
    [apiRef, assets]
  );

  const ensureImageFilesLoaded = useCallback(
    (elements: readonly ExcalidrawElement[]) => {
      const api = apiRef.current;
      if (!api || !assets || elements.length === 0) return;

      const existingFileIds = new Set(
        Object.values(api.getFiles()).map((file) => file.id)
      );

      for (const element of elements) {
        if (
          element.type === 'image' &&
          element.fileId &&
          !existingFileIds.has(element.fileId) &&
          !requestedFileIdsRef.current.has(element.fileId)
        ) {
          void loadImageFile(element.fileId);
        }
      }
    },
    [apiRef, assets, loadImageFile]
  );
  const uploadFile = useCallback(
    (file: File) => {
      if (!assets || !requests.current)
        return Promise.reject(new Error('Image uploads are not available'));
      return assets.upload(file, requests.current.signal);
    },
    [assets]
  );
  return { ensureImageFilesLoaded, uploadFile };
}
