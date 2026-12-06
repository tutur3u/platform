const EDGE_FILE_NAME_CHAR = /[\s.-]/;

function trimEdgeFileNameChars(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && EDGE_FILE_NAME_CHAR.test(value[start]!)) start += 1;
  while (end > start && EDGE_FILE_NAME_CHAR.test(value[end - 1]!)) end -= 1;
  return value.slice(start, end);
}

/** Builds a portable `.md` file name from a document title. */
export function markdownFileName(name: string | null | undefined): string {
  let base = '';
  for (const char of name ?? '') {
    const code = char.charCodeAt(0);
    base += code < 0x20 || '\\/:*?"<>|'.includes(char) ? '-' : char;
  }
  const cleaned = trimEdgeFileNameChars(
    base.replace(/\s+/g, ' ').replace(/-{2,}/g, '-')
  )
    .slice(0, 120)
    .trim();
  return `${cleaned || 'document'}.md`;
}

/** Document name for an imported file: its first H1, else the file name. */
export function importedDocumentName(
  fileName: string,
  headingTitle: string | null,
  fallback: string
): string {
  if (headingTitle) return headingTitle;
  const stem = fileName.replace(/\.(md|markdown|mdown|mkd|txt)$/i, '').trim();
  return stem.slice(0, 200) || fallback;
}

const MARKDOWN_EXTENSION = /\.(md|markdown|mdown|mkd|txt)$/i;
const MARKDOWN_TYPES = new Set([
  '',
  'text/markdown',
  'text/x-markdown',
  'text/plain',
]);

/** Whether a picked or dropped file should be read as Markdown. */
export function isMarkdownFile(file: { name: string; type: string }): boolean {
  return MARKDOWN_EXTENSION.test(file.name) && MARKDOWN_TYPES.has(file.type);
}
