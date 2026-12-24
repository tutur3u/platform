import { extname } from 'node:path';
import { classifyFile } from '../data/text-extract';
import { LumenError } from '../errors';

const TEXT_FILES = new Set(['log', 'rst', 'org', 'tex', 'tsv', 'yaml', 'yml', 'xml', 'markdown', 'text', 'srt', 'vtt']);
export const code = (error: unknown) => error instanceof LumenError ? error.code : 'data_file_invalid';
export const titleOf = (name: string) => name.slice(0, name.length - extname(name).length).replace(/[_]+/g, ' ').trim() || name;

/** How a file is read, from its name: 'media' for one that needs another program, and null for one that is not read. */
export function fileType(path: string) {
  const extension = extname(path).slice(1).toLowerCase();
  if (TEXT_FILES.has(extension)) return 'text/plain';
  try {
    const { mime, media } = classifyFile(path);
    return media ? 'media' : mime;
  } catch (error) {
    return code(error) === 'data_file_old' ? 'old' : null;
  }
}
