'use client';

import type { Editor } from '@tiptap/react';
import { Copy, RotateCw, TriangleAlert } from '@tuturuuu/icons';
import { Alert, AlertDescription, AlertTitle } from '@tuturuuu/ui/alert';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { useTranslations } from 'next-intl';
import { documentToMarkdown } from '@tuturuuu/docs-core/markdown';

interface DocsConflictNoticeProps {
  editorRef: { current: Editor | null };
}

/**
 * Shown once the server refuses a save because another copy of the document
 * was saved first. Saving stops; this tab keeps its text until the reader
 * copies it or reloads the latest version.
 */
export function DocsConflictNotice({ editorRef }: DocsConflictNoticeProps) {
  const t = useTranslations('docs-app.conflict');

  const copyText = async () => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    try {
      await navigator.clipboard.writeText(documentToMarkdown(editor.getJSON()));
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy_failed'));
    }
  };

  return (
    <Alert variant="warning" className="mx-4 mt-4 w-auto md:mx-8">
      <TriangleAlert />
      <AlertTitle>{t('title')}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-wrap items-center gap-3">
          <span>{t('description')}</span>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={copyText}>
              <Copy className="h-4 w-4" />
              {t('copy')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.location.reload()}
            >
              <RotateCw className="h-4 w-4" />
              {t('reload')}
            </Button>
          </div>
        </div>
      </AlertDescription>
    </Alert>
  );
}
