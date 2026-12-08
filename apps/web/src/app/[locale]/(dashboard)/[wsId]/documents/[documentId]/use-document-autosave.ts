'use client';
import type { JSONContent } from '@tiptap/react';
import {
  createWorkspaceDocumentWriter,
  InternalApiError,
  type UpdateWorkspaceDocumentPayload,
  WorkspaceDocumentConflictError,
} from '@tuturuuu/internal-api';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { useTranslations } from 'next-intl';
import { type RefObject, useCallback, useEffect, useState } from 'react';
import { resolveDocumentImageSources } from './document-image-sources';
import type { SyncStatus } from './document-sync-indicator';

export function useDocumentAutosave(
  wsId: string,
  documentId: string | undefined,
  initialDocument: Partial<WorkspaceDocument> | null,
  flushPendingRef: RefObject<(() => JSONContent | null) | undefined>,
  updateSyncStatus: (status: SyncStatus) => void,
  /** A live room owns the body; title and visibility stay unconditional. */
  realtime = false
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
  // Every write from this editor (body, name, visibility) goes through one
  // writer, so each carries the version the previous one produced.
  const [writer] = useState(() =>
    documentId
      ? createWorkspaceDocumentWriter({
          workspaceId: wsId,
          documentId,
          baseUpdatedAt: initialDocument?.updated_at,
          conditional: !realtime,
        })
      : null
  );
  // Sidebar moves of this document in this tab go through the same writer.
  useEffect(() => writer?.register(), [writer]);
  const [conflict, setConflict] = useState(false);

  const reportConflict = useCallback(() => {
    setConflict(true);
    updateSyncStatus({
      type: 'error',
      message: t('docs-conflict.status'),
      timestamp: Date.now(),
      retryable: false,
    });
  }, [t, updateSyncStatus]);
  // Whichever write meets the conflict, including a sidebar move, the notice
  // and the unsaved status appear at once.
  useEffect(() => writer?.subscribe(reportConflict), [reportConflict, writer]);

  /**
   * Saves document fields through the shared writer. Resolves `conflict`
   * when the document changed elsewhere; other failures reject.
   */
  const saveFields = useCallback(
    async (
      payload: Omit<UpdateWorkspaceDocumentPayload, 'base_updated_at'>
    ): Promise<'saved' | 'conflict'> => {
      if (!writer) throw new Error('The document is not loaded');
      try {
        await writer.save(payload);
        return 'saved';
      } catch (error) {
        if (error instanceof WorkspaceDocumentConflictError) {
          reportConflict();
          return 'conflict';
        }
        throw error;
      }
    },
    [reportConflict, writer]
  );

  const saveContentToDatabase = useCallback(
    async (newContent: JSONContent | null) => {
      if (!documentId) return;
      // The body is only kept locally once the document changed elsewhere.
      if (writer?.conflicted) {
        reportConflict();
        return;
      }

      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });

      try {
        const contentString = newContent ? JSON.stringify(newContent) : null;
        if ((await saveFields({ content: contentString })) === 'conflict')
          return;

        updateSyncStatus({
          type: 'saved',
          message: t('common.saved'),
          timestamp: Date.now(),
        });

        return true;
      } catch (error) {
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
          message: t('common.error_saving'),
          timestamp: Date.now(),
        });
      }
    },
    [documentId, reportConflict, saveFields, t, updateSyncStatus, writer]
  );

  const handleContentChange = useCallback(
    (newContent: JSONContent | null) => {
      setContent(newContent);
      void saveContentToDatabase(newContent);
    },
    [saveContentToDatabase]
  );

  const handleRetrySave = useCallback(() => {
    if (writer?.conflicted) {
      reportConflict();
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
  }, [reportConflict, t, saveContentToDatabase, updateSyncStatus, writer]);

  return {
    content,
    conflict,
    handleContentChange,
    handleRetrySave,
    saveFields,
  };
}
