import { CODE_ENDS, codeMime } from '../data/code-types';

/** What a file of a source can be. `cut` is a part of `done`: only its beginning was kept. `unneeded` ones are in no other number. */
export const IMPORT_STATES = ['done', 'cut', 'skipped', 'failed', 'waiting', 'missing', 'unneeded'] as const;
export type ImportState = (typeof IMPORT_STATES)[number];
/** Stands for files that are in no folder inside the source. No folder can have this name. */
export const NO_FOLDER = '.';

/** Kinds of files by the end of their name, as a person tells them apart. */
const KINDS = {
  text: ['md', 'markdown', 'txt', 'text', 'log', 'rst', 'org', 'tex', 'srt', 'vtt'],
  pdf: ['pdf'],
  word: ['doc', 'docx', 'odt', 'rtf', 'pages', 'epub'],
  sheet: ['xls', 'xlsx', 'ods', 'csv', 'tsv', 'numbers'],
  slides: ['ppt', 'pptx', 'odp', 'key'],
  mail: ['eml', 'msg', 'mbox'],
  web: ['html', 'htm', 'xml', 'json', 'yaml', 'yml'],
  code: CODE_ENDS,
  image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'svg', 'tif', 'tiff', 'bmp', 'avif'],
  media: ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'],
} as const;
export type FileKind = keyof typeof KINDS | 'other';
export const FILE_KINDS = [...Object.keys(KINDS), 'other'] as FileKind[];
const KIND = new Map<string, FileKind>(Object.entries(KINDS).flatMap(([kind, ends]) => ends.map((end) => [end, kind as FileKind] as const)));
export const kindOf = (path: string): FileKind => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const kind = name.includes('.') ? KIND.get(name.slice(name.lastIndexOf('.') + 1).toLowerCase()) : undefined;
  // Some files with code are known by their whole name.
  return kind ?? (codeMime(name) ? 'code' : 'other');
};
