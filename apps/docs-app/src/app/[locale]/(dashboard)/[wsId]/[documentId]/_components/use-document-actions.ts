'use client';

import { useQueryClient } from '@tanstack/react-query';
import { documentHierarchyQueryKey } from '@tuturuuu/docs-core/hierarchy';
import {
  deleteWorkspaceDocument,
  uploadWorkspaceStorageFile,
  WorkspaceDocumentConflictError,
  type WorkspaceDocumentWriter,
} from '@tuturuuu/internal-api';
import { buildWorkspaceStorageShareUrl } from '@tuturuuu/storage-core/signed-url-policy';
import type { WorkspaceDocument } from '@tuturuuu/types';
import debounce from 'lodash/debounce';
import { useTranslations } from 'next-intl';
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useRouter } from '@/i18n/routing';
import { docsKeys } from '../../_lib/queries';
import type { SyncStatus } from './document-sync-indicator';

type EditableDocument = Partial<WorkspaceDocument>;

/** Name, visibility, delete and image upload for the open document. */
export function useDocumentActions({
  wsId,
  document,
  setDocument,
  writer,
  onConflict,
}: {
  wsId: string;
  document: EditableDocument;
  setDocument: Dispatch<SetStateAction<EditableDocument>>;
  /** Shared with autosave so every write carries the latest version. */
  writer: WorkspaceDocumentWriter;
  onConflict: () => void;
}) {
  const t = useTranslations('common');
  const tDocs = useTranslations('docs-app');
  const router = useRouter();
  const queryClient = useQueryClient();
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    type: 'saved',
    message: t('saved'),
    timestamp: Date.now(),
  });
  // Coalesces bursts of status changes into one render.
  const updateSyncStatus = useMemo(
    () =>
      debounce((status: SyncStatus) => {
        setSyncStatus({ ...status, timestamp: Date.now() });
      }, 100),
    []
  );
  useEffect(() => () => updateSyncStatus.cancel(), [updateSyncStatus]);

  const report = (type: SyncStatus['type'], key: string) =>
    updateSyncStatus({ type, message: t(key), timestamp: Date.now() });
  /** Saving stopped because another copy saved first; nothing retries. */
  const reportConflict = useCallback(() => {
    onConflict();
    updateSyncStatus({
      type: 'error',
      message: tDocs('conflict.status'),
      timestamp: Date.now(),
      retryable: false,
    });
  }, [onConflict, tDocs, updateSyncStatus]);
  const invalidateLists = () => {
    void queryClient.invalidateQueries({ queryKey: docsKeys.all(wsId) });
    void queryClient.invalidateQueries({
      queryKey: documentHierarchyQueryKey(wsId),
    });
  };

  const remove = async () => {
    try {
      if (document.id) await deleteWorkspaceDocument(wsId, document.id);
      invalidateLists();
      router.push(`/${wsId}`);
    } catch (error) {
      console.error(error);
      report('error', 'error_deleting');
    }
  };

  const updateVisibility = async (is_public: boolean) => {
    report('saving', 'updating');
    try {
      await writer.save({ is_public });
      setDocument((previous) => ({ ...previous, is_public }));
      report('saved', 'visibility_updated');
    } catch (error) {
      if (error instanceof WorkspaceDocumentConflictError)
        return reportConflict();
      console.error(error);
      report('error', 'error_updating_visibility');
    }
  };

  const rename = async (name: string | undefined) => {
    if (!name || !document.id) return;
    report('saving', 'saving');
    try {
      await writer.save({ name });
      invalidateLists();
      setDocument((previous) => ({ ...previous, name }));
      report('saved', 'name_updated');
    } catch (error) {
      if (error instanceof WorkspaceDocumentConflictError)
        return reportConflict();
      console.error(error);
      report('error', 'error_updating_name');
    }
  };

  const uploadImage = useCallback(
    async (file: File): Promise<string> => {
      const extension = file.name.split('.').pop();
      const name = `${Date.now()}-${Math.random().toString(36).substring(2)}.${extension}`;
      const upload = await uploadWorkspaceStorageFile(
        wsId,
        new File([file], name, { type: file.type }),
        { path: 'documents' }
      );
      if (!upload.finalize?.success) {
        throw new Error(
          upload.finalize?.error || 'Failed to finalize uploaded file'
        );
      }
      // Embed the stable sign-on-read URL, never a long-lived bearer token:
      // each image load gets a fresh one-hour URL after an access check.
      return buildWorkspaceStorageShareUrl(wsId, upload.path);
    },
    [wsId]
  );

  return {
    syncStatus,
    updateSyncStatus,
    reportConflict,
    // Once saving stopped on a conflict, typing keeps the unsaved status.
    markSaving: () =>
      writer.conflicted ? reportConflict() : report('saving', 'saving'),
    remove,
    updateVisibility,
    rename,
    uploadImage,
  };
}
