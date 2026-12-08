'use client';
import type { JSONContent } from '@tiptap/react';
import {
  InternalApiError,
  WorkspaceDocumentConflictError,
  type WorkspaceDocumentWriter,
} from '@tuturuuu/internal-api';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { useTranslations } from 'next-intl';
import { type RefObject, useCallback, useEffect, useState } from 'react';
import { docsErrorDetail } from '../../_lib/error-reason';
import { resolveDocumentImageSources } from './document-image-sources';
import type { SyncStatus } from './document-sync-indicator';

export function useDocumentAutosave(
  wsId: string,
  documentId: string | undefined,
  initialDocument: Partial<WorkspaceDocument> | null,
  flushPendingRef: RefObject<(() => JSONContent | null) | undefined>,
  updateSyncStatus: (status: SyncStatus) => void,
  writer: WorkspaceDocumentWriter,
  onConflict: () => void
) {
  const t = useTranslations();
  const [content, setContent] = useState<JSONContent | null>(() => {
    if (initialDocument?.content) {
      try {
        const parsed =
          typeof initialDocument.content === 'string'
            ? JSON.parse(initialDocument.content)
            : initialDocument.content;
        return parsed && typeof parsed === 'object'
          ? resolveDocumentImageSources(parsed)
          : parsed;
      } catch {
        const contentStr =
          typeof initialDocument.content === 'string'
            ? initialDocument.content
            : String(initialDocument.content);
        return {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: contentStr }],
            },
          ],
        };
      }
    }
    return null;
  });
  // Sidebar moves of this document in this tab go through the same writer,
  // and whichever write meets a conflict raises it at once.
  useEffect(() => writer.register(), [writer]);
  useEffect(() => writer.subscribe(onConflict), [onConflict, writer]);

  const saveContentToDatabase = useCallback(
    async (newContent: JSONContent | null) => {
      if (!documentId) return;
      // The body is only kept locally once the document changed elsewhere.
      if (writer.conflicted) {
        onConflict();
        return;
      }

      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });

      try {
        const contentString = newContent ? JSON.stringify(newContent) : null;
        await writer.save({ content: contentString });

        updateSyncStatus({
          type: 'saved',
          message: t('common.saved'),
          timestamp: Date.now(),
        });

        return true;
      } catch (error) {
        if (error instanceof WorkspaceDocumentConflictError) {
          onConflict();
          return;
        }
        if (
          error instanceof InternalApiError &&
          error.code === 'DOCS_ROOM_ACTIVE'
        ) {
          updateSyncStatus({
            type: 'error',
            message: t('docs-realtime.reopen'),
            timestamp: Date.now(),
            retryable: false,
          });
          return;
        }
        console.error('Error saving document:', error);
        updateSyncStatus({
          type: 'error',
          message: t('docs-app.save_failed', {
            reason: t(`docs-app.error.${docsErrorDetail(error).reason}_title`),
          }),
          timestamp: Date.now(),
        });
      }
    },
    [documentId, onConflict, t, updateSyncStatus, writer]
  );

  const handleContentChange = useCallback(
    (newContent: JSONContent | null) => {
      setContent(newContent);
      void saveContentToDatabase(newContent);
    },
    [saveContentToDatabase]
  );

  const handleRetrySave = useCallback(() => {
    if (writer.conflicted) {
      onConflict();
      return;
    }
    if (flushPendingRef.current) {
      const currentContent = flushPendingRef.current();
      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });
      void saveContentToDatabase(currentContent);
    }
  }, [onConflict, t, saveContentToDatabase, updateSyncStatus, writer]);

  return { content, handleContentChange, handleRetrySave };
}
