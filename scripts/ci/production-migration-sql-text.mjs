// Text-level helpers for the migration SQL classifier: lexing checks,
// string literals at parse-tree positions, and edits to short PL/pgSQL
// fragments made on PostgreSQL's own tokens (pg-parser.mjs).
import { parseSql, scanSql, SqlParseError } from './pg-parser.mjs';

export class SqlScanError extends Error {}

const toScanError = (error) =>
  error instanceof SqlParseError ? new SqlScanError(error.message) : error;

function scan(text) {
  try {
    return scanSql(text);
  } catch (error) {
    throw toScanError(error);
  }
}

const isComment = (token) =>
  token.tokenName === 'C_COMMENT' || token.tokenName === 'SQL_COMMENT';
const sliceBytes = (buffer, start, end) =>
  buffer.subarray(start, end).toString('utf8');

export function lineOf(text, index) {
  return text.slice(0, index).split(/\r\n?|\n/u).length;
}

// Skips the whitespace and comments that lead a statement's text.
export function leadingTrivia(text) {
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/u.test(text[i])) i += 1;
    if (text.startsWith('--', i)) {
      const end = text.slice(i).search(/[\r\n]/u);
      if (end === -1) return text.length;
      i += end;
    } else if (text.startsWith('/*', i)) {
      let depth = 0;
      do {
        if (text.startsWith('/*', i)) {
          depth += 1;
          i += 2;
        } else if (text.startsWith('*/', i)) {
          depth -= 1;
          i += 2;
        } else if (i >= text.length) return text.length;
        else i += 1;
      } while (depth > 0);
    } else return i;
  }
}

export function charOffset(text, byteOffset) {
  return sliceBytes(Buffer.from(text, 'utf8'), 0, byteOffset).length;
}

// A standard string ('...') ends at the same quote whether or not
// backslashes escape, as they do with standard_conforming_strings off,
// unless an odd run of backslashes meets a quote. A multibyte
// client_encoding can read a non-ASCII byte and the next ASCII byte as one
// character; of the bytes it can take that way, only this punctuation
// changes how SQL is read.
const ESCAPED_QUOTE = /(?<!\\)(?:\\\\)*\\'/u;
const SWALLOWED = /[^\x00-\x7F][:;<=>?@[\\\]^`{|}~]/u;

// A migration can change standard_conforming_strings or client_encoding in
// ways the guard cannot see (a routine it did not create), so text is read
// only when neither setting can change how it reads. This is a property of
// the text: comments and other quoting may refuse in error, never admit.
export function lexicalCheck(text) {
  if (ESCAPED_QUOTE.test(text))
    throw new SqlScanError(
      'a backslash before a quote reads differently when standard_conforming_strings is off'
    );
  if (SWALLOWED.test(text))
    throw new SqlScanError(
      'punctuation after a non-ASCII character reads differently in a multibyte client_encoding'
    );
}

export function readSql(text) {
  lexicalCheck(text);
  try {
    return parseSql(text);
  } catch (error) {
    throw toScanError(error);
  }
}

// Dollar-quotes `body` with a tag that first occurs where it closes the body,
// also when the body ends with part of the tag.
export function dollarQuote(body) {
  let tag = '$guard$';
  for (let n = 0; `${body}${tag}`.indexOf(tag) !== body.length; n += 1)
    tag = `$guard${n}$`;
  return `${tag}${body}${tag}`;
}

// The string literal at UTF-8 byte `location` of `text` (after an AS keyword
// when `afterAs`): { start, end, dollar, value } with character offsets, or
// undefined when no standard or dollar-quoted string starts there.
export function stringAt(text, location, afterAs) {
  let at = charOffset(text, location);
  if (afterAs) {
    if (!/^as\b/iu.test(text.slice(at, at + 3))) return undefined;
    at += 2;
    at += leadingTrivia(text.slice(at));
  }
  const tag = /^\$(?:(?:[A-Za-z_]|[^\x00-\x7F])(?:\w|[^\x00-\x7F])*)?\$/u.exec(
    text.slice(at)
  )?.[0];
  if (tag) {
    const close = text.indexOf(tag, at + tag.length);
    if (close === -1) return undefined;
    const end = close + tag.length;
    return {
      start: at,
      end,
      dollar: true,
      value: text.slice(at + tag.length, close),
    };
  }
  if (text[at] !== "'") return undefined;
  for (let i = at + 1; i < text.length; i += 1) {
    if (text[i] !== "'") continue;
    if (text[i + 1] === "'") i += 1;
    else {
      const value = text.slice(at + 1, i).replaceAll("''", "'");
      return { start: at, end: i + 1, dollar: false, value };
    }
  }
  return undefined;
}

// Returns `statement` with its routine body, the string after AS at byte
// `location` whose value is `source`, replaced by `body`; or null.
export function withBody(statement, location, source, body) {
  const found = stringAt(statement, location, true);
  if (found?.value !== source) return null;
  return `${statement.slice(0, found.start)}${dollarQuote(body)}${statement.slice(found.end)}`;
}

const identifier = (token) => {
  if (token?.tokenName !== 'IDENT' && !(token?.keywordKind > 0))
    return undefined;
  return token.text.startsWith('"')
    ? token.text.slice(1, -1).replaceAll('""', '"')
    : token.text.toLowerCase();
};

// Indexes of the tokens that start a declaration: the first token after
// DECLARE or after a `;` in a DECLARE section, which ends at BEGIN.
function declarationStarts(tokens) {
  const starts = [];
  let section = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const text = tokens[i].text.toLowerCase();
    if (text === 'declare') section = true;
    else if (text === 'begin') section = false;
    else if (
      section &&
      i > 0 &&
      ['declare', ';'].includes(tokens[i - 1].text.toLowerCase())
    )
      starts.push(i);
  }
  return starts;
}

const DECLARATION_END = new Set([';', ':=', '=', 'default', 'not', 'collate']);
const TYPE_PUNCTUATION = new Set(['.', '%', '[', ']', '(', ')', ',']);
const UNKNOWN_FIELD = /^"([^".]+)\.[^"]+" is not a known variable/u;

// The parser has no catalog, so it cannot see the fields of a variable
// declared with a table's row type and rejects assignments to them. Declaring
// that variable as `record`, whose fields resolve at run time, changes no
// statement: only the type tokens of each declaration of that name in a
// DECLARE section (up to its `;`, `:=`, `=`, DEFAULT, NOT NULL or COLLATE)
// are replaced, and a span holding anything but type tokens is not touched.
// Returns the new body, or null when no declaration can be retyped.
export function retypeAsRecord(body, message) {
  const word = UNKNOWN_FIELD.exec(message)?.[1];
  if (!word) return null;
  const all = scan(body);
  const comments = all.filter(isComment);
  const tokens = all.filter((token) => !isComment(token));
  const spans = [];
  for (const i of declarationStarts(tokens)) {
    const name = identifier(tokens[i]);
    if (name !== word && name !== word.toLowerCase()) continue;
    let j = i + 1;
    if (tokens[j]?.text.toLowerCase() === 'constant') j += 1;
    const first = j;
    while (
      j < tokens.length &&
      !DECLARATION_END.has(tokens[j].text.toLowerCase()) &&
      (identifier(tokens[j]) !== undefined ||
        TYPE_PUNCTUATION.has(tokens[j].text) ||
        tokens[j].tokenName === 'ICONST')
    )
      j += 1;
    if (j === first || !DECLARATION_END.has(tokens[j]?.text.toLowerCase()))
      return null;
    const span = { start: tokens[first].start, end: tokens[j - 1].end };
    if (comments.some((c) => c.start >= span.start && c.start < span.end))
      return null;
    spans.push(span);
  }
  const buffer = Buffer.from(body, 'utf8');
  if (spans.every((s) => /^record$/iu.test(sliceBytes(buffer, s.start, s.end))))
    return null;
  let result = '';
  let at = 0;
  for (const { start, end } of spans) {
    result += `${sliceBytes(buffer, at, start)}record`;
    at = end;
  }
  return result + sliceBytes(buffer, at);
}

// The parser drops the initializer of a variable declared `record`. Returns
// the initializer text of every declaration of the `names` given, or null
// when a declaration of one cannot be read.
export function recordInitializers(body, names) {
  const buffer = Buffer.from(body, 'utf8');
  const tokens = scan(body).filter((token) => !isComment(token));
  const found = new Set();
  const initializers = [];
  for (const i of declarationStarts(tokens)) {
    const name = identifier(tokens[i]);
    if (!names.has(name)) continue;
    found.add(name);
    let j = i + 1;
    while (
      j < tokens.length &&
      !DECLARATION_END.has(tokens[j].text.toLowerCase())
    )
      j += 1;
    if (tokens[j]?.text.toLowerCase() === 'not') {
      if (tokens[j + 1]?.text.toLowerCase() !== 'null') return null;
      j += 2;
    }
    const end = tokens[j]?.text.toLowerCase();
    if (end === ';') continue;
    if (end !== ':=' && end !== '=' && end !== 'default') return null;
    let depth = 0;
    let k = j + 1;
    for (; k < tokens.length; k += 1) {
      const text = tokens[k].text;
      if (text === '(' || text === '[') depth += 1;
      else if (text === ')' || text === ']') depth -= 1;
      else if (text === ';' && depth === 0) break;
    }
    if (k === tokens.length) return null;
    initializers.push(sliceBytes(buffer, tokens[j].end, tokens[k].start));
  }
  return found.size === names.size ? initializers : null;
}
