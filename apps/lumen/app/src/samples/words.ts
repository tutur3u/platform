import { LumenError } from '../errors';

/** The words in a file that Lumen does not read, for looking at it only. */
export function wordsOf(bytes: Buffer) {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new LumenError('data_file_format', 415); }
  if (text.includes('\0')) throw new LumenError('data_file_format', 415);
  return text;
}
