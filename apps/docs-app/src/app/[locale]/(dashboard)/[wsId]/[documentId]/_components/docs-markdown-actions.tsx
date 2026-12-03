'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import { Ellipsis, FileDown, FileUp, Printer } from '@tuturuuu/icons';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { type ReactNode, useRef, useState } from 'react';
import {
  documentToMarkdown,
  markdownFileName,
} from '@tuturuuu/docs-core/markdown';
import {
  downloadTextFile,
  importErrorKey,
  readMarkdownFile,
} from '../../_markdown/read-markdown-file';

interface PendingImport {
  doc: JSONContent;
  fileName: string;
}

interface DocsMarkdownActionsProps {
  documentName: string;
  editorRef: { current: Editor | null };
  getFallbackContent: () => JSONContent | null;
  readOnly?: boolean;
  /** Further items below a separator, such as delete. */
  extraItems?: ReactNode;
}

/** Export, import and print actions for the Docs editor header. */
export function DocsMarkdownActions({
  documentName,
  editorRef,
  getFallbackContent,
  readOnly = false,
  extraItems,
}: DocsMarkdownActionsProps) {
  const t = useTranslations('docs-markdown');
  const tCommon = useTranslations('common');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);

  const exportMarkdown = () => {
    const editor = editorRef.current;
    const json =
      editor && !editor.isDestroyed ? editor.getJSON() : getFallbackContent();
    downloadTextFile(
      markdownFileName(documentName),
      documentToMarkdown(json),
      'text/markdown;charset=utf-8'
    );
  };

  const printDocument = () => {
    const previousTitle = window.document.title;
    if (documentName) window.document.title = documentName;
    window.print();
    window.document.title = previousTitle;
  };

  const pickFile = async (file: File | undefined) => {
    if (!file || readOnly) return;
    const result = await readMarkdownFile(file);
    if (!result.ok) {
      toast.error(t(importErrorKey(result.reason)));
      return;
    }
    setPending({ doc: result.doc, fileName: result.fileName });
  };

  const confirmReplace = () => {
    const editor = editorRef.current;
    if (readOnly || !pending || !editor || editor.isDestroyed) {
      toast.error(t('import_failed'));
      setPending(null);
      return;
    }
    // Emitting the update routes the new content through the normal autosave.
    editor.commands.setContent(pending.doc, { emitUpdate: true });
    toast.success(t('imported', { file: pending.fileName }));
    setPending(null);
  };

  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 pointer-coarse:size-11"
            aria-label={t('actions')}
          >
            <Ellipsis className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={exportMarkdown}>
            <FileDown className="h-4 w-4" />
            {t('export_markdown')}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={readOnly}
            onSelect={() => fileInputRef.current?.click()}
          >
            <FileUp className="h-4 w-4" />
            {t('import_markdown')}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={printDocument}>
            <Printer className="h-4 w-4" />
            {t('print')}
          </DropdownMenuItem>
          {extraItems && (
            <>
              <DropdownMenuSeparator />
              {extraItems}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={fileInputRef}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        className="hidden"
        aria-label={t('import_markdown')}
        onChange={(event) => {
          void pickFile(event.target.files?.[0]);
          event.target.value = '';
        }}
      />

      <AlertDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('replace_title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('replace_description', { file: pending?.fileName ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tCommon('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={confirmReplace}>
              {t('replace_confirm')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
