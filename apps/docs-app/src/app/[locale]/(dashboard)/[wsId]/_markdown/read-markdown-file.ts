import {
  type DocNode,
  isMarkdownFile,
  MAX_MARKDOWN_IMPORT_BYTES,
  markdownTitle,
  markdownToDocument,
} from '@tuturuuu/docs-core/markdown';

export type MarkdownFileResult =
  | { ok: true; doc: DocNode; title: string | null; fileName: string }
  | { ok: false; reason: 'type' | 'size' | 'read' };

/** Reads a picked or dropped file and parses it into editor JSON. */
export async function readMarkdownFile(
  file: File
): Promise<MarkdownFileResult> {
  if (!isMarkdownFile(file)) return { ok: false, reason: 'type' };
  if (file.size > MAX_MARKDOWN_IMPORT_BYTES)
    return { ok: false, reason: 'size' };
  try {
    const doc = markdownToDocument(await file.text());
    return { ok: true, doc, title: markdownTitle(doc), fileName: file.name };
  } catch (error) {
    console.error('Failed to read Markdown file:', error);
    return { ok: false, reason: 'read' };
  }
}

/** Saves text as a download without leaving the page. */
export function downloadTextFile(fileName: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Message key for a failed file read, under the `docs-markdown` namespace. */
export function importErrorKey(reason: 'type' | 'size' | 'read') {
  return reason === 'type'
    ? 'import_invalid_type'
    : reason === 'size'
      ? 'import_too_large'
      : 'import_failed';
}
