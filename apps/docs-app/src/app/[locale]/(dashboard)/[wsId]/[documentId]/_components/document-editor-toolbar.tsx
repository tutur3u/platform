'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import { ChevronLeft, Globe2, Lock, Share2 } from '@tuturuuu/icons';
import type { WorkspaceDocument } from '@tuturuuu/types';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { type RefObject, useRef } from 'react';
import { Link } from '@/i18n/routing';
import { DocsMarkdownActions } from './docs-markdown-actions';
import { DocumentDeleteDialog } from './document-delete-dialog';
import {
  DocumentSyncIndicator,
  type SyncStatus,
} from './document-sync-indicator';

export function DocumentEditorToolbar({
  wsId,
  document,
  syncStatus,
  editorRef,
  content,
  readOnly,
  realtime,
  onRetry,
  onRename,
  onTyping,
  onShare,
  onDelete,
}: {
  wsId: string;
  document: Partial<WorkspaceDocument>;
  syncStatus: SyncStatus;
  editorRef: RefObject<Editor | null>;
  content: JSONContent | null;
  readOnly: boolean;
  realtime: boolean;
  onRetry: () => void;
  onRename: (name: string | undefined) => void;
  onTyping: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations();
  const nameRef = useRef<HTMLInputElement | null>(null);
  const rename = () => onRename(nameRef.current?.value);

  return (
    <div className="z-50 shrink-0 border-b bg-background" data-docs-print-hide>
      <div className="flex items-center justify-between gap-2 px-2 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="sm"
            // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
            className="shrink-0 gap-1 px-2 text-muted-foreground hover:text-foreground"
            asChild
          >
            <Link
              href={`/${wsId}`}
              aria-label={t('docs-markdown.back_to_docs')}
            >
              <ChevronLeft className="size-4" />
              <span className="hidden sm:inline">
                {t('docs-markdown.plural')}
              </span>
            </Link>
          </Button>
          <div className="flex min-w-0 items-center gap-3">
            <Input
              ref={nameRef}
              type="text"
              defaultValue={document.name || ''}
              placeholder={t('docs-markdown.untitled')}
              aria-label={t('documents.document-name')}
              // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
              className="field-sizing-content h-9 min-w-[8ch] max-w-[40ch] border-0 bg-transparent px-1.5 font-semibold text-lg shadow-none focus-visible:bg-muted focus-visible:ring-0"
              onChange={onTyping}
              onBlur={rename}
              onKeyDown={(event) => event.key === 'Enter' && rename()}
            />
            <DocumentSyncIndicator status={syncStatus} onRetry={onRetry} />
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
                className="gap-1.5 text-muted-foreground hover:text-foreground"
                aria-label={t('common.share')}
                disabled={!document.id}
                onClick={onShare}
              >
                {document.is_public ? (
                  <Globe2 className="size-4 text-dynamic-green" />
                ) : (
                  <Lock className="size-4" />
                )}
                <Share2 className="size-4 sm:hidden" />
                <span className="hidden sm:inline">{t('common.share')}</span>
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
            readOnly={readOnly}
          />
          <DocumentDeleteDialog disabled={realtime} onDelete={onDelete} />
        </div>
      </div>
    </div>
  );
}
