'use client';

import type { Editor } from '@tiptap/react';
import type { ReactNode } from 'react';
import { CitationLayer } from './citation/citation-layer';
import type { RichTextEditorProps } from './editor-props';

/** Wraps the editor in the citation layer when citations are configured. */
export function CitationScope({
  editor,
  config,
  readOnly,
  children,
}: {
  editor: Editor | null;
  config: RichTextEditorProps['citations'];
  readOnly: boolean;
  children: ReactNode;
}) {
  if (!config) return children;
  return (
    <CitationLayer editor={editor} config={config} readOnly={readOnly}>
      {children}
    </CitationLayer>
  );
}
