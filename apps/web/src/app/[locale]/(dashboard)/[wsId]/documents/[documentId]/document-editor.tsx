'use client';

import { useQueryClient } from '@tanstack/react-query';
import { documentHierarchyQueryKey } from '@/lib/documents/hierarchy';
import type { Editor, JSONContent } from '@tiptap/react';
import { ChevronLeft, Globe2, Lock, Share2 } from '@tuturuuu/icons';
import {
  uploadWorkspaceStorageFile,
  deleteWorkspaceDocument as deleteDocument,
  updateWorkspaceDocument as updateDocument,
} from '@tuturuuu/internal-api';
import { buildWorkspaceStorageShareUrl } from '@tuturuuu/storage-core/signed-url-policy';
import type { WorkspaceDocument } from '@tuturuuu/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import debounce from 'lodash/debounce';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DocumentShareDialog from '../document-share-dialog';
import { useDocumentCitations } from './citations/use-document-citations';
import { resolveDocumentImageSources } from './document-image-sources';
import { DocumentNotFound } from './document-not-found';
import {
  DocumentSyncIndicator,
  type SyncStatus,
} from './document-sync-indicator';
import { DocsMarkdownActions } from './docs-markdown-actions';
import './docs-print.css';

interface DocumentEditorProps {
  documentId: string;
  wsId: string;
  initialDocument: Partial<WorkspaceDocument> | null;
}

export function DocumentEditor({
  documentId,
  wsId,
  initialDocument,
}: DocumentEditorProps) {
  const t = useTranslations();
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const flushPendingRef = useRef<(() => JSONContent | null) | undefined>(
    undefined
  );

  const [document, setDocument] = useState<Partial<WorkspaceDocument> | null>(
    initialDocument
  );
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
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    type: 'saved',
    message: t('common.saved'),
    timestamp: Date.now(),
  });
  const [isShareDialogOpen, setIsShareDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();
  const citations = useDocumentCitations(wsId);

  // Debounced sync status update
  const updateSyncStatus = useMemo(
    () =>
      debounce((newStatus: SyncStatus) => {
        setSyncStatus({
          ...newStatus,
          timestamp: Date.now(),
        });
      }, 100),
    []
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      updateSyncStatus.cancel();
    };
  }, [updateSyncStatus]);

  const handleDelete = async () => {
    if (document && wsId && documentId) {
      try {
        if (document.id) await deleteDocument(wsId, document.id);
        void queryClient.invalidateQueries({
          queryKey: documentHierarchyQueryKey(wsId),
        });
        router.push(`/${wsId}/documents`);
      } catch (error) {
        console.error(error);
        updateSyncStatus({
          type: 'error',
          message: t('common.error_deleting'),
          timestamp: Date.now(),
        });
      }
    }
  };

  const handleUpdateVisibility = async (is_public: boolean) => {
    if (document && documentId) {
      updateSyncStatus({
        type: 'saving',
        message: t('common.updating'),
        timestamp: Date.now(),
      });

      try {
        await updateDocument(wsId, documentId, { is_public });
        setDocument((prevDoc) => ({ ...prevDoc, is_public }));

        updateSyncStatus({
          type: 'saved',
          message: t('common.visibility_updated'),
          timestamp: Date.now(),
        });
      } catch (error) {
        console.error(error);
        updateSyncStatus({
          type: 'error',
          message: t('common.error_updating_visibility'),
          timestamp: Date.now(),
        });
      }
    }
  };

  const handleNameInputChange = () => {
    updateSyncStatus({
      type: 'saving',
      message: t('common.saving'),
      timestamp: Date.now(),
    });
  };

  const handleNameChange = async () => {
    const newName = nameInputRef.current?.value;
    if (newName && document) {
      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });

      try {
        if (!document.id) return;

        await updateDocument(wsId, document.id, { name: newName });
        void queryClient.invalidateQueries({
          queryKey: documentHierarchyQueryKey(wsId),
        });

        setDocument((prevDoc) => ({ ...prevDoc, name: newName }));
        updateSyncStatus({
          type: 'saved',
          message: t('common.name_updated'),
          timestamp: Date.now(),
        });
      } catch (error) {
        console.error(error);
        updateSyncStatus({
          type: 'error',
          message: t('common.error_updating_name'),
          timestamp: Date.now(),
        });
      }
    }
  };

  const saveContentToDatabase = useCallback(
    async (newContent: JSONContent | null) => {
      if (!document?.id) return;

      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });

      try {
        const contentString = newContent ? JSON.stringify(newContent) : null;
        await updateDocument(wsId, document.id, {
          content: contentString,
        });

        updateSyncStatus({
          type: 'saved',
          message: t('common.saved'),
          timestamp: Date.now(),
        });

        return true;
      } catch (error) {
        console.error('Error saving document:', error);
        updateSyncStatus({
          type: 'error',
          message: t('common.error_saving'),
          timestamp: Date.now(),
        });
        throw error;
      }
    },
    [document?.id, t, updateSyncStatus, wsId]
  );

  const handleContentChange = useCallback(
    (newContent: JSONContent | null) => {
      setContent(newContent);
      saveContentToDatabase(newContent);
    },
    [saveContentToDatabase]
  );

  const handleRetrySave = useCallback(() => {
    if (flushPendingRef.current) {
      const currentContent = flushPendingRef.current();
      updateSyncStatus({
        type: 'saving',
        message: t('common.saving'),
        timestamp: Date.now(),
      });
      saveContentToDatabase(currentContent).catch(() => {
        updateSyncStatus({
          type: 'error',
          message: t('common.error_saving'),
          timestamp: Date.now(),
        });
      });
    }
  }, [t, saveContentToDatabase, updateSyncStatus]);

  const handleImageUpload = useCallback(
    async (file: File): Promise<string> => {
      if (!wsId) {
        throw new Error('Workspace ID not found');
      }

      // Generate unique filename
      const fileExt = file.name.split('.').pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`;
      const uploadResult = await uploadWorkspaceStorageFile(
        wsId,
        new File([file], fileName, { type: file.type }),
        {
          path: 'documents',
        }
      );

      if (!uploadResult.finalize?.success) {
        throw new Error(
          uploadResult.finalize?.error || 'Failed to finalize uploaded file'
        );
      }

      // Embed the stable sign-on-read URL, never a long-lived bearer token:
      // each image load gets a fresh one-hour URL after an access check.
      return buildWorkspaceStorageShareUrl(wsId, uploadResult.path);
    },
    [wsId]
  );

  if (!document) return <DocumentNotFound wsId={wsId} />;

  return (
    <div className="-m-4 flex h-screen flex-col overflow-hidden">
      <div
        className="z-50 shrink-0 border-b bg-background"
        data-docs-print-hide
      >
        <div className="flex items-center justify-between gap-2 px-2 py-2 sm:px-4">
          <div className="flex min-w-0 items-center gap-1 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground"
              aria-label={t('docs-markdown.back_to_docs')}
              onClick={() => router.push(`/${wsId}/documents`)}
            >
              <ChevronLeft className="h-4 w-4" />
              <span className="hidden sm:inline">
                {t('docs-markdown.plural')}
              </span>
            </Button>
            <div className="flex min-w-0 items-center gap-2">
              <Input
                ref={nameInputRef}
                type="text"
                defaultValue={document.name || ''}
                placeholder={t('docs-markdown.untitled')}
                aria-label={t('documents.document-name')}
                className="h-9 w-fit min-w-0 border bg-transparent px-2 font-medium text-lg focus-visible:ring-0"
                onChange={handleNameInputChange}
                onBlur={handleNameChange}
                onKeyDown={(e) => e.key === 'Enter' && handleNameChange()}
              />
              <DocumentSyncIndicator
                status={syncStatus}
                onRetry={handleRetrySave}
              />
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-foreground"
              aria-label={t('common.share')}
              onClick={() => setIsShareDialogOpen(true)}
            >
              <Share2 className="h-4 w-4" />
              <span className="hidden sm:inline">{t('common.share')}</span>
            </Button>

            <div className="mx-1 hidden h-5 w-px bg-border sm:mx-2 sm:block" />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon"
                  variant="ghost"
                  className={cn(
                    'h-8 w-8 transition-colors',
                    !document.id && 'pointer-events-none opacity-50'
                  )}
                  onClick={() => setIsShareDialogOpen(true)}
                >
                  {document.is_public ? (
                    <Globe2 className="h-4 w-4 text-dynamic-green" />
                  ) : (
                    <Lock className="h-4 w-4 text-muted-foreground" />
                  )}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={4}>
                {document.is_public
                  ? t('common.public_document')
                  : t('common.private_document')}
              </TooltipContent>
            </Tooltip>

            <DocsMarkdownActions
              documentName={document.name || ''}
              editorRef={editorRef}
              getFallbackContent={() => content}
            />

            <AlertDialog
              open={isDeleteDialogOpen}
              onOpenChange={setIsDeleteDialogOpen}
            >
              <AlertDialogTrigger asChild>
                <Button variant="destructive" size="sm">
                  {t('common.delete')}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>
                    {t('common.confirm_delete_title')}
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('common.confirm_delete_description')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction onClick={handleDelete}>
                    {t('common.delete')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </div>

      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        data-docs-print-root
      >
        <h1 className="mb-6 hidden font-bold text-3xl print:block">
          {document.name}
        </h1>
        <RichTextEditor
          editorRef={editorRef}
          content={content}
          onChange={handleContentChange}
          readOnly={false}
          writePlaceholder={t('documents.start_writing')}
          className="h-full flex-1 border-0 p-4 focus-visible:outline-0 focus-visible:ring-0 md:p-8"
          workspaceId={wsId}
          onImageUpload={handleImageUpload}
          flushPendingRef={flushPendingRef}
          citations={citations}
        />
      </div>

      {document.id && (
        <DocumentShareDialog
          isOpen={isShareDialogOpen}
          onClose={() => setIsShareDialogOpen(false)}
          documentId={document.id}
          isPublic={document.is_public!}
          onUpdateVisibility={handleUpdateVisibility}
        />
      )}
    </div>
  );
}
