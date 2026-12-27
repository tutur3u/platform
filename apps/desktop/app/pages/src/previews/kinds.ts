import { DOCX, XLSX } from '../data/office-types';

/** Which reader makes a table of a file. */
export function tableKind(name: string, mime = ''): 'csv' | 'xlsx' | undefined {
  if (/\.(?:csv|tsv)$/i.test(name) || mime === 'text/csv') return 'csv';
  return /\.xlsx$/i.test(name) || mime === XLSX ? 'xlsx' : undefined;
}

export const isWord = (name: string, mime = '') => /\.docx$/i.test(name) || mime === DOCX;
export const isMarkdown = (name: string, mime = '') => /\.(?:md|markdown)$/i.test(name) || mime === 'text/markdown';

const ENDINGS = { mail: /\.(?:eml|msg)$/i, slides: /\.pptx$/i, json: /\.json$/i, code: /\.(?:ya?ml|xml)$/i, plain: /\.(?:txt|log)$/i } as const;
export type WordsKind = 'table' | 'markdown' | keyof typeof ENDINGS;

/** How the text of a file is best shown, from its name. Undefined for one that has no form of its own. */
export function wordsKind(name: string, mime = ''): WordsKind | undefined {
  if (tableKind(name, mime) === 'csv') return 'table';
  if (isMarkdown(name, mime)) return 'markdown';
  if (mime === 'application/json') return 'json';
  return (Object.keys(ENDINGS) as (keyof typeof ENDINGS)[]).find((kind) => ENDINGS[kind].test(name));
}
/** Those whose text is the file itself, and not something Lumen wrote down from it. */
export const isWhole = (kind?: WordsKind) => kind !== undefined && kind !== 'mail' && kind !== 'slides';
