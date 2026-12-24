import { LumenError } from '../errors';
import { CODE_KEY, holdsKey, keySearch, PIECE } from './code-keys';
import { withAbout } from './file-about';
import { RAW_MAX_TEXT } from './raw-types';

/** UTF-8, UTF-16 when the text says so, or what old Windows programs wrote. A program under the name of its source is no text. */
function encodingOf(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes.subarray(0, 8_192).includes(0)) throw new LumenError('data_file_invalid');
  const strict = new TextDecoder('utf-8', { fatal: true });
  try {
    for (let at = 0; at < bytes.length; at += PIECE) strict.decode(bytes.subarray(at, at + PIECE), { stream: true });
    strict.decode();
    return 'utf-8';
  } catch { return 'windows-1252'; }
}

/** The text piece by piece, so that a long file is never held twice. */
function* decoded(bytes: Uint8Array) {
  const decoder = new TextDecoder(encodingOf(bytes));
  for (let at = 0; at < bytes.length; at += PIECE) yield decoder.decode(bytes.subarray(at, at + PIECE), { stream: true });
  yield decoder.decode();
}

/** A file in which a key or password was found is left out as a whole. Cutting it out would leave behind what is not recognised. */
function refuse(found: boolean) {
  if (found) throw new LumenError(CODE_KEY);
}

/** A source file as it is, below the name of its language. All of it is searched, also what is too long to be read, since its original may be kept. */
export function parseCode(bytes: Uint8Array, language: string) {
  const search = keySearch(language);
  let text = '';
  for (const piece of decoded(bytes)) {
    refuse(search.add(piece));
    // Two letters for one at the most, where each line ends with two.
    if (text.length < RAW_MAX_TEXT * 2) text += piece;
  }
  refuse(search.end());
  return withAbout([['Language', language]], text.replaceAll('\r\n', '\n').trimEnd().slice(0, RAW_MAX_TEXT));
}

const RESULT = 2_000;
type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown) => Array.isArray(value) ? value as unknown[] : [];
/** Notebooks keep a text whole or line by line. */
const words = (value: unknown) => (typeof value === 'string' ? value : list(value).filter((line) => typeof line === 'string').join('')).trim();
/** Colors for a terminal. */
const plain = (text: string) => text.replace(/\u001b\[[\d;]*[A-Za-z]/g, '');

/** Cells that a notebook hands to a command line as a whole, and languages that are one. */
const SHELL_CELL = /^%%(?:bash|sh|zsh|script|system|sx|cmd|powershell|pwsh|writefile|file)\b/;
const SHELLS = new Set(['bash', 'sh', 'zsh', 'fish', 'shell', 'powershell', 'pwsh']);
/** What a cell gives to a command line, where a value needs no quotes: lines like `!export …` and `%env …`, and what they go on with. */
const commands = (text: string, language: string) => SHELLS.has(language.toLowerCase()) || SHELL_CELL.test(text) ? text
  : (text.match(/^[ \t]{0,20}[!%](?:[^\n]*\\\n)*[^\n]*/gm) ?? []).join('\n');

/** Every text a notebook holds, whether it is read or not. A short one comes with its name, which may say what it is. */
function* everything(book: Json) {
  const open: unknown[] = [book];
  while (open.length) {
    const value = open.pop();
    if (typeof value === 'string') yield plain(value);
    else if (Array.isArray(value)) {
      if (!value.every((item) => typeof item === 'string')) { for (const item of value) open.push(item); continue; }
      yield plain(value.join(''));
      // Lines bring their own ends. Other lists are words that stand apart.
      if (value.some((item, at) => at < value.length - 1 && !item.endsWith('\n'))) yield plain(value.join('\n'));
    } else if (value && typeof value === 'object') for (const [name, item] of Object.entries(value)) {
      if (typeof item === 'string' && item.length <= 300) yield `${JSON.stringify(name)}: ${JSON.stringify(plain(item))}`;
      else yield JSON.stringify(name);
      open.push(item);
    }
  }
}

/** Searches all of it, since the original may be kept with what is not read: long results, pages, and cells after the first many. */
function searchBook(book: Json, cells: Json[], language: string) {
  const code = keySearch(''), shell = keySearch('Shell');
  for (const text of everything(book)) refuse(code.add(`${text}\n\n`));
  for (const cell of cells) if (cell.cell_type === 'code') refuse(shell.add(`${commands(words(cell.source ?? cell.input), language)}\n`));
  refuse(code.end() || shell.end());
}

/** A notebook cell by cell: its notes, its code and what the code said. Pictures and pages it made are left out. */
export function parseNotebook(bytes: Uint8Array) {
  let book: Json;
  try { book = object(JSON.parse([...decoded(bytes)].join('').replace(/^\ufeff/, ''))); } catch { throw new LumenError('data_file_invalid'); }
  const about = object(book.metadata);
  const language = words(object(about.language_info).name) || words(object(about.kernelspec).language);
  // Older ones keep their cells in sheets.
  const cells = (Array.isArray(book.cells) ? list(book.cells) : list(book.worksheets).flatMap((sheet) => list(object(sheet).cells))).map(object);
  if (!Array.isArray(book.cells) && !Array.isArray(book.worksheets)) throw new LumenError('data_file_invalid');
  searchBook(book, cells, language);
  const blocks: string[] = [];
  let length = 0;
  for (const cell of cells) {
    if (length > RAW_MAX_TEXT) break;
    const text = words(cell.source ?? cell.input);
    const found = cell.cell_type === 'code' ? text && [`\`\`\`${language}\n${text}\n\`\`\``] || [] : text ? [text] : [];
    for (const output of cell.cell_type === 'code' ? list(cell.outputs).map(object) : []) {
      const said = plain(words(output.text) || words(object(output.data)['text/plain']));
      const problem = output.ename ? `${words(output.ename)}: ${plain(words(output.evalue))}` : '';
      const shown = problem || said || (Object.keys(object(output.data)).some((type) => type.startsWith('image/')) ? 'a picture, which is not read' : '');
      if (shown) found.push(`${problem ? 'Error' : 'Output'}: ${shown.slice(0, RESULT)}${shown.length > RESULT ? ' [goes on]' : ''}`);
    }
    blocks.push(...found);
    length += found.reduce((sum, item) => sum + item.length + 2, 0);
  }
  const text = blocks.join('\n\n').slice(0, RAW_MAX_TEXT);
  refuse(holdsKey(text, ''));
  return withAbout([['Title', words(about.title)], ['Author', list(about.authors).map((author) => words(object(author).name)).filter(Boolean).join(', ')], ['Language', language]], text);
}
