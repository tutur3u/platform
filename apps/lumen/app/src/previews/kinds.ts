import { XLSX } from '../data/office-types';

/** Which reader makes a table of a file. */
export function tableKind(name: string, mime = ''): 'csv' | 'xlsx' | undefined {
  if (/\.(?:csv|tsv)$/i.test(name) || mime === 'text/csv') return 'csv';
  return /\.xlsx$/i.test(name) || mime === XLSX ? 'xlsx' : undefined;
}
