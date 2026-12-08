'use client';

import { useQuery } from '@tanstack/react-query';
import type { Editor, JSONContent } from '@tiptap/react';
import {
  createWorkspaceDocumentWriter,
  getCurrentUserProfile,
} from '@tuturuuu/internal-api';
import { RichTextEditor } from '@tuturuuu/ui/text-editor/editor';
import {
  ToolbarLabelsProvider,
  toolbarLabelsFrom,
} from '@tuturuuu/ui/text-editor/toolbar-labels';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import DocumentShareDialog from '../../_components/document-share-dialog';
import { useDocumentTitleText } from '../../_components/use-document-meta';
import { useDocumentCitations } from '../_citations/use-document-citations';
import { collaboratorName } from './collaborator-name';
import { DocsConflictNotice } from './docs-conflict-notice';
import { DocsRealtimeStatus } from './docs-realtime-status';
import {
  DocumentEditorToolbar,
  type EditorDocument,
} from './document-editor-toolbar';
import { DocumentOutline } from './document-outline';
import { OUTLINE_MIN_HEADINGS } from './document-outline-model';
import { DocumentOutlineToggle } from './document-outline-toggle';
import { useDocsRealtime } from './use-docs-realtime';
import { useDocumentActions } from './use-document-actions';
import { useDocumentAutosave } from './use-document-autosave';
import { useDocumentOutline } from './use-document-outline';
import './docs-print.css';

interface DocumentEditorProps {
  documentId: string;
  wsId: string;
  initialDocument: EditorDocument;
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
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const outline = useDocumentOutline(editor, scrollRef);
  const showOutline = outline.headings.length >= OUTLINE_MIN_HEADINGS;
  const flushPendingRef = useRef<(() => JSONContent | null) | undefined>(
    undefined
  );
  const [document, setDocument] = useState(initialDocument);
  const titleOf = useDocumentTitleText();
  const [shareOpen, setShareOpen] = useState(false);
  const citations = useDocumentCitations(wsId);
  // Body, name and visibility saves share one writer, so each carries the
  // version the previous one produced and a stale copy cannot overwrite.
  // A live room owns the body, so its title and visibility writes carry no
  // version.
  const [writer] = useState(() =>
    createWorkspaceDocumentWriter({
      workspaceId: wsId,
      documentId,
      baseUpdatedAt: initialDocument.updated_at,
      conditional: !realtime,
    })
  );
  // Sidebar moves of this document in this tab go through the same writer.
  useEffect(() => writer.register(), [writer]);
  const [conflict, setConflict] = useState(false);
  const onConflict = useCallback(() => setConflict(true), []);
  const actions = useDocumentActions({
    wsId,
    document,
    setDocument,
    writer,
    onConflict,
  });
  const { content, handleContentChange, handleRetrySave } = useDocumentAutosave(
    wsId,
    document.id,
    initialDocument,
    flushPendingRef,
    actions.updateSyncStatus,
    writer,
    actions.reportConflict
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
    <div className="flex h-[calc(100dvh-3rem)] flex-col overflow-hidden bg-background">
      <DocumentEditorToolbar
        wsId={wsId}
        document={document}
        syncStatus={actions.syncStatus}
        editorRef={editorRef}
        content={content}
        readOnly={readOnly}
        realtime={realtime}
        provider={room?.loaded ? room.provider : undefined}
        outlineToggle={
          showOutline && (
            <DocumentOutlineToggle
              headings={outline.headings}
              active={outline.active}
              onSelect={outline.goTo}
            />
          )
        }
        onRetry={handleRetrySave}
        onRename={(name) => void actions.rename(name)}
        onTyping={actions.markSaving}
        onShare={() => setShareOpen(true)}
        onDelete={() => void actions.remove()}
      />
      <div className="flex min-h-0 flex-1">
        <div
          ref={scrollRef}
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto"
          data-docs-print-root
        >
          <h1 className="mb-6 hidden font-bold text-3xl print:block">
            {titleOf(document)}
          </h1>
          {conflict && <DocsConflictNotice editorRef={editorRef} />}
          {realtime && (
            <DocsRealtimeStatus
              status={room?.status ?? 'connecting'}
              unsent={room?.unsent ?? false}
              editorRef={editorRef}
              documentName={document.name || ''}
            />
          )}
          <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-3 pt-4 md:px-6 md:pt-6">
            <ToolbarLabelsProvider labels={toolbarLabels} slashCommands>
              <RichTextEditor
                editorRef={editorRef}
                onEditorReady={setEditor}
                content={content}
                onChange={realtime ? undefined : handleContentChange}
                readOnly={readOnly}
                allowCollaboration={!!room?.loaded}
                yjsDoc={room?.loaded ? room.provider.doc : undefined}
                yjsProvider={room?.loaded ? room.provider : undefined}
                collaborationUser={collaborationUser}
                writePlaceholder={t('start_writing')}
                fillHeight
                // oxlint-disable-next-line shadcn/no-restyle -- the reading column draws no frame of its own
                className="border-0 px-2 pb-24 focus-visible:outline-0 focus-visible:ring-0 md:px-4"
                workspaceId={wsId}
                onImageUpload={actions.uploadImage}
                flushPendingRef={realtime ? undefined : flushPendingRef}
                citations={citations}
              />
            </ToolbarLabelsProvider>
          </div>
        </div>
        {showOutline && (
          <aside
            className="hidden w-64 shrink-0 overflow-y-auto border-l px-3 py-8 xl:block"
            data-docs-print-hide
          >
            <DocumentOutline
              headings={outline.headings}
              active={outline.active}
              onSelect={outline.goTo}
            />
          </aside>
        )}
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
