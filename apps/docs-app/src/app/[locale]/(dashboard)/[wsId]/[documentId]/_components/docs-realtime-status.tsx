'use client';

import type { Editor } from '@tiptap/react';
import type { DocsSyncState } from '@tuturuuu/realtime/documents';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { downloadTextFile } from '../../_markdown/read-markdown-file';

export function DocsRealtimeStatus({
  status,
  unsent,
  editorRef,
  documentName,
}: {
  status: DocsSyncState;
  unsent: boolean;
  editorRef: { current: Editor | null };
  documentName: string;
}) {
  const t = useTranslations('docs-realtime');
  // Quiet while healthy: only connecting, pending or failing states speak.
  if (status === 'published' && !unsent) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-1 text-muted-foreground text-sm md:px-8">
      <span role="status">
        {t(status)}
        {unsent && (status === 'offline' || status === 'unavailable')
          ? ` ${t('draft')}`
          : ''}
      </span>
      {unsent && (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            const editor = editorRef.current;
            if (editor && !editor.isDestroyed)
              downloadTextFile(
                `${documentName || t('draft-name')}.json`,
                JSON.stringify(editor.getJSON()),
                'application/json'
              );
          }}
        >
          {t('download')}
        </Button>
      )}
    </div>
  );
}
