'use client';

import {
  type WikiMarkdownVariant,
  WikiMarkdownView,
} from '@tuturuuu/ui/wiki/wiki-markdown-view';
import Link from 'next/link';

/** Client Markdown renderer wired to Next Link for SPA transitions in Web fallback. */
export function WikiMarkdownClient({
  markdown,
  internalPrefixes,
  className,
  variant,
}: {
  markdown: string;
  internalPrefixes: readonly string[];
  className?: string;
  variant?: WikiMarkdownVariant;
}) {
  return (
    <WikiMarkdownView
      className={className}
      internalPrefixes={internalPrefixes}
      linkComponent={Link}
      markdown={markdown}
      variant={variant}
    />
  );
}
