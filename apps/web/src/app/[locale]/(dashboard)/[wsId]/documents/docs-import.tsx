'use client';

import { FileUp } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type DragEvent, type ReactNode, useRef, useState } from 'react';
import { useImportMarkdownDocument } from './markdown/use-import-markdown-document';

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer.types).includes('Files');
}

/** Picks a Markdown file and creates a new doc from it. */
export function DocsImportButton({
  wsId,
  routeWsId,
}: {
  wsId: string;
  routeWsId?: string;
}) {
  const t = useTranslations('docs-markdown');
  const inputRef = useRef<HTMLInputElement | null>(null);
  const importDocument = useImportMarkdownDocument(wsId, routeWsId);

  return (
    <>
      <Button
        variant="outline"
        disabled={importDocument.isPending}
        onClick={() => inputRef.current?.click()}
      >
        <FileUp className="size-4" />
        {/* Phones keep the header on one row; the name stays for screen readers. */}
        <span className="max-sm:sr-only">
          {importDocument.isPending ? t('importing') : t('import_markdown')}
        </span>
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        className="hidden"
        aria-label={t('import_markdown')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) importDocument.mutate(file);
          event.target.value = '';
        }}
      />
    </>
  );
}

/** Accepts a dropped Markdown file anywhere over the docs list. */
export function DocsImportDropZone({
  wsId,
  routeWsId,
  children,
}: {
  wsId: string;
  routeWsId?: string;
  children: ReactNode;
}) {
  const t = useTranslations('docs-markdown');
  const importDocument = useImportMarkdownDocument(wsId, routeWsId);
  const [dragging, setDragging] = useState(false);

  return (
    <div
      className="relative"
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setDragging(false);
        }
      }}
      onDrop={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file && !importDocument.isPending) importDocument.mutate(file);
      }}
    >
      {children}
      <div
        aria-hidden={!dragging}
        className={cn(
          'pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border-2 border-primary border-dashed bg-background/90 font-medium text-foreground transition-opacity',
          dragging ? 'opacity-100' : 'opacity-0'
        )}
      >
        <span className="flex items-center gap-2">
          <FileUp className="h-5 w-5" />
          {t('drop_hint')}
        </span>
      </div>
    </div>
  );
}
