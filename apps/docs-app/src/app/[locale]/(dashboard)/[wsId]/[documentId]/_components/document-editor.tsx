'use client';

import { useQuery } from '@tanstack/react-query';
import type { Editor, JSONContent } from '@tiptap/react';
import { getCurrentUserProfile } from '@tuturuuu/internal-api';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import {
  ToolbarLabelsProvider,
  toolbarLabelsFrom,
} from '@tuturuuu/ui/text-editor/toolbar-labels';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import DocumentShareDialog from '../../_components/document-share-dialog';
import { useDocumentCitations } from '../_citations/use-document-citations';
import { collaboratorName } from './collaborator-name';
import { DocsRealtimeStatus } from './docs-realtime-status';
import { DocumentEditorToolbar } from './document-editor-toolbar';
import { useDocsRealtime } from './use-docs-realtime';
import { useDocumentActions } from './use-document-actions';
import { useDocumentAutosave } from './use-document-autosave';
import './docs-print.css';

interface DocumentEditorProps {
  documentId: string;
  wsId: string;
  initialDocument: Partial<WorkspaceDocument>;
  realtime?: boolean;
}

export function DocumentEditor({
  documentId,
  wsId,
  initialDocument,
  realtime = false,
}: DocumentEditorProps) {
  const t = useTranslations('documents');
  const tDocs = useTranslations('docs-app');
  const toolbarLabels = useMemo(
    () => toolbarLabelsFrom((key) => tDocs(`toolbar.${key}`)),
    [tDocs]
  );
  const editorRef = useRef<Editor | null>(null);
  const flushPendingRef = useRef<(() => JSONContent | null) | undefined>(
    undefined
  );
  const [document, setDocument] = useState(initialDocument);
  const [shareOpen, setShareOpen] = useState(false);
  const citations = useDocumentCitations(wsId);
  const actions = useDocumentActions({
    wsId,
    documentId,
    document,
    setDocument,
  });
  const { content, handleContentChange, handleRetrySave } = useDocumentAutosave(
    wsId,
    document.id,
    initialDocument,
    flushPendingRef,
    actions.updateSyncStatus
  );
  const room = useDocsRealtime(realtime, wsId, documentId);
  const readOnly = realtime && (!room?.loaded || room.status === 'unavailable');
  const { data: profile } = useQuery({
    queryKey: ['docs-app', 'current-user-profile'],
    queryFn: () => getCurrentUserProfile(),
    enabled: realtime,
    staleTime: 5 * 60_000,
  });
  const roomUser = room?.user;
  const collaborationUser = useMemo(
    () =>
      roomUser && {
        ...roomUser,
        name: collaboratorName(profile, tDocs('collaborator')),
      },
    [roomUser, profile, tDocs]
  );

  return (
    <div className="flex h-[calc(100dvh-3rem)] flex-col overflow-hidden rounded-lg border bg-background">
      <DocumentEditorToolbar
        wsId={wsId}
        document={document}
        syncStatus={actions.syncStatus}
        editorRef={editorRef}
        content={content}
        readOnly={readOnly}
        realtime={realtime}
        onRetry={handleRetrySave}
        onRename={(name) => void actions.rename(name)}
        onTyping={actions.markSaving}
        onShare={() => setShareOpen(true)}
        onDelete={() => void actions.remove()}
      />
      <div
        className="flex min-h-0 flex-1 flex-col overflow-hidden"
        data-docs-print-root
      >
        <h1 className="mb-6 hidden font-bold text-3xl print:block">
          {document.name}
        </h1>
        {realtime && (
          <DocsRealtimeStatus
            status={room?.status ?? 'connecting'}
            unsent={room?.unsent ?? false}
            editorRef={editorRef}
            documentName={document.name || ''}
          />
        )}
        <ToolbarLabelsProvider labels={toolbarLabels} slashCommands>
          <RichTextEditor
            editorRef={editorRef}
            content={content}
            onChange={realtime ? undefined : handleContentChange}
            readOnly={readOnly}
            allowCollaboration={!!room?.loaded}
            yjsDoc={room?.loaded ? room.provider.doc : undefined}
            yjsProvider={room?.loaded ? room.provider : undefined}
            collaborationUser={collaborationUser}
            writePlaceholder={t('start_writing')}
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="h-full flex-1 border-0 p-4 focus-visible:outline-0 focus-visible:ring-0 md:p-8"
            workspaceId={wsId}
            onImageUpload={actions.uploadImage}
            flushPendingRef={realtime ? undefined : flushPendingRef}
            citations={citations}
          />
        </ToolbarLabelsProvider>
      </div>
      {document.id && (
        <DocumentShareDialog
          isOpen={shareOpen}
          onClose={() => setShareOpen(false)}
          documentId={document.id}
          isPublic={!!document.is_public}
          onUpdateVisibility={actions.updateVisibility}
        />
      )}
    </div>
  );
}
