import { LumenError } from '../errors';

const SHOWN = ['from', 'to', 'cc', 'date', 'subject'];

/** Words outside ASCII in the head of a mail, such as `=?utf-8?b?…?=`. */
function decoded(value: string) {
  return value.replace(/(=\?[^?\s]+\?[bq]\?[^?\s]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bq])\?([^?\s]*)\?=/gi, (whole, charset: string, way: string, text: string) => {
    try {
      const bytes = way.toLowerCase() === 'b' ? Buffer.from(text, 'base64')
        : Buffer.from(text.replaceAll('_', ' ').replace(/=([0-9a-f]{2})/gi, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16))), 'latin1');
      return new TextDecoder(charset).decode(bytes);
    } catch { return whole; }
  });
}

/** Who wrote to whom and when, above what a plain mail says. Any other mail stays as it is in the file. */
function mail(text: string) {
  const [, head, body] = /^([\s\S]*?)\r?\n\r?\n([\s\S]*)$/.exec(text) ?? [];
  if (!head || body === undefined) return text;
  const lines = head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).map((line) => /^([\w-]+):\s*(.*)$/.exec(line));
  const field = (name: string) => lines.find((line) => line?.[1]!.toLowerCase() === name)?.[2];
  if (!/^text\/plain\b|^$/i.test(field('content-type') ?? '') || !/^(?:[78]bit|binary|)$/i.test(field('content-transfer-encoding')?.trim() ?? '')) return text;
  const shown = lines.filter((line) => line && SHOWN.includes(line[1]!.toLowerCase())).map((line) => `${line![1]}: ${decoded(line![2]!)}`);
  return `${shown.join('\n')}\n\n${body}`;
}

/** The words in a file that Lumen does not read, for looking at it only. */
export function wordsOf(path: string, bytes: Buffer) {
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new LumenError('data_file_format', 415); }
  if (text.includes('\0')) throw new LumenError('data_file_format', 415);
  return /\.eml$/i.test(path) ? mail(text) : text;
}
