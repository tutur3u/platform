'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import {
  ChevronLeft,
  ChevronRight,
  Globe2,
  Lock,
  Share2,
  Trash2,
} from '@tuturuuu/icons';
import type { DocsDocumentProvider } from '@tuturuuu/realtime/documents';
import type { WorkspaceDocumentSource } from '@tuturuuu/internal-api/documents';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { BreadcrumbLink } from '@tuturuuu/ui/breadcrumb';
import { Button } from '@tuturuuu/ui/button';
import { DropdownMenuItem } from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import { type ReactNode, type RefObject, useRef, useState } from 'react';
import { Link } from '@/i18n/routing';
import { useDocumentTitleText } from '../../_components/use-document-meta';
import { documentTitle } from '../../_lib/document-display';
import { DocsCollaborators } from './docs-collaborators';
import { DocsMarkdownActions } from './docs-markdown-actions';
import { DocumentDeleteDialog } from './document-delete-dialog';
import {
  DocumentSyncIndicator,
  type SyncStatus,
} from './document-sync-indicator';

export type EditorDocument = Partial<WorkspaceDocument> & {
  source?: WorkspaceDocumentSource;
};

/**
 * The doc's header: where it lives, its name and save state, then who is
 * here, Share and the rest of the actions.
 */
export function DocumentEditorToolbar({
  wsId,
  document,
  syncStatus,
  editorRef,
  content,
  readOnly,
  realtime,
  provider,
  outlineToggle,
  onRetry,
  onRename,
  onTyping,
  onShare,
  onDelete,
}: {
  wsId: string;
  document: EditorDocument;
  syncStatus: SyncStatus;
  editorRef: RefObject<Editor | null>;
  content: JSONContent | null;
  readOnly: boolean;
  realtime: boolean;
  provider?: DocsDocumentProvider;
  outlineToggle?: ReactNode;
  onRetry: () => void;
  onRename: (name: string | undefined) => void;
  onTyping: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations();
  const nameRef = useRef<HTMLInputElement | null>(null);
  const [deleting, setDeleting] = useState(false);
  const rename = () => onRename(nameRef.current?.value);
  const titleOf = useDocumentTitleText();
  // A name nobody chose stays out of the field, so the list's title shows as
  // its placeholder and blurring the empty field keeps the stored name.
  const chosenName =
    documentTitle(document).kind === 'named' ? (document.name ?? '') : '';
  const VisibilityIcon = document.is_public ? Globe2 : Lock;

  return (
    <header
      className="z-50 flex shrink-0 items-center gap-2 border-b bg-background px-3 py-2 sm:px-4"
      data-docs-print-hide
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        {/*
          The Sorbet breadcrumb slot gives this compact link a 44px tap area on
          touch. On phones that area reaches 8px past the chevron, so the nav
          keeps 8px more room before the title and the area ends before it.
        */}
        <nav
          aria-label={t('docs-editor.breadcrumb')}
          className="shrink-0 max-sm:pointer-coarse:mr-2"
        >
          <BreadcrumbLink asChild>
            <Link
              href={`/${wsId}`}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-muted-foreground text-sm hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronLeft aria-hidden className="size-4 sm:hidden" />
              <span className="max-sm:sr-only">
                {t('docs-markdown.plural')}
              </span>
            </Link>
          </BreadcrumbLink>
        </nav>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground max-sm:hidden"
        />
        <Input
          ref={nameRef}
          type="text"
          defaultValue={chosenName}
          placeholder={titleOf(document)}
          aria-label={t('documents.document-name')}
          // oxlint-disable-next-line shadcn/no-restyle -- the title reads as text until focused, like the heading it names
          className="field-sizing-content h-8 w-auto min-w-[8ch] max-w-[40ch] border-0 max-sm:truncate bg-transparent px-1.5 font-semibold text-base shadow-none focus-visible:bg-muted focus-visible:ring-0"
          onChange={onTyping}
          onBlur={rename}
          onKeyDown={(event) => event.key === 'Enter' && rename()}
        />
        <DocumentSyncIndicator status={syncStatus} onRetry={onRetry} />
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <DocsCollaborators provider={provider} />
        {outlineToggle}
        <Button
          variant="outline"
          size="sm"
          title={
            document.is_public
              ? t('common.public_document')
              : t('common.private_document')
          }
          disabled={!document.id}
          onClick={onShare}
        >
          {/* Phones keep the title's room: a share glyph, with the label for screen readers. */}
          <Share2 aria-hidden className="size-4 sm:hidden" />
          <VisibilityIcon aria-hidden className="size-4 max-sm:hidden" />
          <span className="max-sm:sr-only">{t('common.share')}</span>
        </Button>
        <DocsMarkdownActions
          documentName={document.name || ''}
          editorRef={editorRef}
          getFallbackContent={() => content}
          readOnly={readOnly}
          extraItems={
            <DropdownMenuItem
              variant="destructive"
              // A live room fences deletes, so the action is off while it is open.
              disabled={realtime}
              onSelect={() => setDeleting(true)}
            >
              <Trash2 className="size-4" />
              {t('common.delete')}
            </DropdownMenuItem>
          }
        />
      </div>
      <DocumentDeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        onDelete={onDelete}
      />
    </header>
  );
}
