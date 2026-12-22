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
// changes how SQL is read, and any of them that UESCAPE makes the escape
// character of a U&'...' string.
const ESCAPED_QUOTE = /(?<!\\)(?:\\\\)*\\'/u;
const SWALLOWED = /[^\x00-\x7F][:;<=>?@[\\\]^`{|}~]/u;
const UESCAPE = /uescape/iu;
// Such an encoding can also map two non-ASCII sequences to one character,
// or lengthen a name past the 63 bytes PostgreSQL keeps of it, so two
// names or dollar-quote tags that differ here can read as one. Only
// comments and the contents of strings may hold non-ASCII characters.
const NON_ASCII = /[^\x00-\x7F]/u;
// The byte pairs that a client_encoding conversion reads as ASCII:
// SHIFT_JIS_2004 reads 0x81 0x5F as a backslash and 0x81 0xB0 as a tilde.
// PostgreSQL's conversions of every other two-byte sequence, of the
// three- and four-byte sequences of EUC_JP, EUC_JIS_2004, EUC_TW,
// MULE_INTERNAL and GB18030, and of the single-byte encodings yield only
// non-ASCII characters.
const TO_ASCII = [Buffer.from([0x81, 0x5f]), Buffer.from([0x81, 0xb0])];
const LINE_END = /[\r\n]/gu;

// The names, quoted names and dollar-quote tags of `text` that PostgreSQL's
// lexer reads as code: neither comments nor the contents of strings. A `$`
// after a letter, digit, `_` or `$` continues a name, so the text after it
// is read as code; any doubt reads more text as code.
const NAME = /(?:[\w$]|[^\x00-\x7F])+/uy;
// A parameter is `$` and digits, and a number has no letter but a radix
// prefix and an exponent: a `$` after either may open a dollar quote.
const NUMBER =
  /\$\d+|0[xXoObB][\da-fA-F_]*|\d[\d_]*(?:\.[\d_]*)?(?:[eE]\d[\d_]*)?/uy;
const TAG = /\$(?:(?:[A-Za-z_]|[^\x00-\x7F])(?:\w|[^\x00-\x7F])*)?\$/uy;
function* codeWords(text) {
  const end = (index) => (index === -1 ? text.length : index);
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (text.startsWith('--', i)) {
      LINE_END.lastIndex = i;
      i = LINE_END.exec(text)?.index ?? text.length;
    } else if (text.startsWith('/*', i)) {
      let depth = 0;
      do {
        if (text.startsWith('/*', i)) ((depth += 1), (i += 2));
        else if (text.startsWith('*/', i)) ((depth -= 1), (i += 2));
        else i += 1;
      } while (depth > 0 && i < text.length);
    } else if (char === "'" || char === '"') {
      // A doubled quote reads as two adjacent quoted parts.
      const close = end(text.indexOf(char, i + 1));
      if (char === '"') yield text.slice(i, close + 1);
      i = close + 1;
    } else {
      TAG.lastIndex = i;
      NAME.lastIndex = i;
      const tag = TAG.exec(text)?.[0];
      NUMBER.lastIndex = i;
      const number = tag ? undefined : NUMBER.exec(text)?.[0];
      const name = tag ? undefined : NAME.exec(text)?.[0];
      if (tag ?? name) yield tag ?? name;
      if (tag) i = end(text.indexOf(tag, i + tag.length)) + tag.length;
      else i += (number ?? name)?.length ?? 1;
    }
  }
}

// The number of unquoted `word` names in the code of `text`, or more.
export function codeWordCount(text, word) {
  let count = 0;
  for (const found of codeWords(text))
    if (found.toLowerCase() === word) count += 1;
  return count;
}

// Rewrites that lexicalCheck admits, for the messages of what it refuses.
const BACKSLASH_HINT = String.raw`write the backslash as E'\\' or chr(92), or use another escape character, such as LIKE 'a!_b' ESCAPE '!'`;
const ESCAPE_HINT = String.raw`write the character in a string as an escape, such as E'\u00e9'`;

// A migration can change standard_conforming_strings or client_encoding in
// ways the guard cannot see (a routine it did not create), so text is read
// only when neither setting can change how it reads. This is a property of
// the text: comments and other quoting may refuse in error, never admit.
export function lexicalCheck(text) {
  if (ESCAPED_QUOTE.test(text))
    throw new SqlScanError(
      `a backslash before a quote reads differently when standard_conforming_strings is off; ${BACKSLASH_HINT}`
    );
  if (SWALLOWED.test(text))
    throw new SqlScanError(
      `punctuation after a non-ASCII character reads differently in a multibyte client_encoding; ${ESCAPE_HINT}, or in a comment put a space after it`
    );
  if (UESCAPE.test(text))
    throw new SqlScanError(
      `a UESCAPE escape character reads differently in a multibyte client_encoding; remove UESCAPE and ${ESCAPE_HINT}`
    );
  if (
    NON_ASCII.test(text) &&
    TO_ASCII.some((pair) => Buffer.from(text, 'utf8').includes(pair))
  )
    throw new SqlScanError(
      `a non-ASCII character reads as ASCII in another client_encoding; ${ESCAPE_HINT}, or in a comment leave it out`
    );
  if (NON_ASCII.test(text) && codeWords(text).some((w) => NON_ASCII.test(w)))
    throw new SqlScanError(
      'a non-ASCII name or dollar-quote tag reads differently in another client_encoding; use only ASCII characters in it'
    );
}

// Strips positions so trees parsed from different offsets compare equal.
export function shape(node) {
  return JSON.stringify(node, (key, value) =>
    key === 'location' || key === 'stmt_location' || key === 'stmt_len'
      ? undefined
      : value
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

const NAMEDATALEN = 64;

// An identifier token's name as PostgreSQL reads it: unquoted names fold
// ASCII letters only, and every name keeps at most NAMEDATALEN - 1 bytes,
// cut at a character boundary. Unicode-escaped names are not read.
const identifier = (token) => {
  if (token?.tokenName !== 'IDENT' && !(token?.keywordKind > 0))
    return undefined;
  const { text } = token;
  if (/^u&/iu.test(text)) return undefined;
  const name = text.startsWith('"')
    ? text.slice(1, -1).replaceAll('""', '"')
    : text.replace(/[A-Z]+/gu, (letters) => letters.toLowerCase());
  const bytes = Buffer.from(name, 'utf8');
  if (bytes.length < NAMEDATALEN) return name;
  let end = NAMEDATALEN - 1;
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString('utf8');
};

// Tokens after which PL/pgSQL can start a block with DECLARE.
const BLOCK_OPENERS = new Set([';', '>>', 'begin', 'then', 'else', 'loop']);

// Indexes of the tokens that start a declaration, or null when the nesting
// cannot be read. PL/pgSQL reserves DECLARE and BEGIN, so only at a
// statement start outside parentheses do they open and close a DECLARE
// section; a declaration starts after DECLARE or a `;` inside one. The body
// may open with compiler options, such as `#variable_conflict use_column`.
function declarationStarts(tokens) {
  const starts = [];
  let section = false;
  let depth = 0;
  let first = 0;
  while (tokens[first]?.text === '#') first += 3;
  for (let i = first; i < tokens.length; i += 1) {
    const text = tokens[i].text.toLowerCase();
    const previous = i > first ? tokens[i - 1].text.toLowerCase() : ';';
    if (text === '(' || text === '[') depth += 1;
    else if (text === ')' || text === ']') depth -= 1;
    if (depth < 0) return null;
    if (depth > 0) continue;
    const label = previous !== '>>' || tokens[i - 3]?.text === '<<';
    if (text === 'declare' && BLOCK_OPENERS.has(previous) && label)
      section = true;
    else if (section && text === 'begin') {
      if (previous !== ';' && previous !== 'declare') return null;
      section = false;
    } else if (section && (previous === 'declare' || previous === ';'))
      starts.push(i);
  }
  return depth === 0 && !section ? starts : null;
}

const DECLARATION_END = new Set([';', ':=', '=', 'default', 'not', 'collate']);
const NOT_VARIABLE = new Set(['alias', 'cursor', 'no', 'scroll']);
const TYPE_PUNCTUATION = new Set(['.', '%', '[', ']', '(', ')', ',']);
const UNKNOWN_FIELD = /^"([^".]+)\.[^"]+" is not a known variable/u;
const TYPE_NAME_KEYS = new Set([
  'A_Const',
  'arrayBounds',
  'Integer',
  'ival',
  'location',
  'names',
  'sval',
  'String',
  'typemod',
  'typmods',
]);

// True when `text` is a type name, as PL/pgSQL declares a variable with it:
// SQL type syntax with constant modifiers, or a name with %TYPE or %ROWTYPE.
function isTypeName(text) {
  const base = text.replace(/\s*%\s*(?:row)?type\s*$/iu, '');
  let tree;
  try {
    lexicalCheck(base);
    tree = parseSql(`SELECT NULL::${base}`);
  } catch (error) {
    if (error instanceof SqlParseError || error instanceof SqlScanError)
      return false;
    throw error;
  }
  const select = tree.stmts?.length === 1 && tree.stmts[0].stmt.SelectStmt;
  const cast = select?.targetList?.length === 1 && select.targetList[0];
  const typeName = cast?.ResTarget?.val?.TypeCast?.typeName;
  if (!typeName || cast.ResTarget.name || Object.keys(select).length !== 3)
    return false;
  let plain = true;
  JSON.stringify(typeName, (key, value) => {
    if (key !== '' && Number.isNaN(Number(key)) && !TYPE_NAME_KEYS.has(key))
      plain = false;
    return value;
  });
  return plain;
}

// Each declaration in the DECLARE sections of `body`: its name, body line
// (as PL/pgSQL counts it), type span and initializer span. Null when a
// declaration cannot be read.
function declarations(body, tokens) {
  const starts = declarationStarts(tokens);
  if (!starts) return null;
  const buffer = Buffer.from(body, 'utf8');
  const found = [];
  for (const i of starts) {
    const name = identifier(tokens[i]);
    if (name === undefined) return null;
    let j = i + 1;
    if (tokens[j]?.text.toLowerCase() === 'constant') j += 1;
    // PL/pgSQL numbers lines by newline characters alone.
    const line = sliceBytes(buffer, 0, tokens[i].start).split('\n').length;
    // Aliases and cursors hold no value of their own; their text runs to
    // the `;` that declarationStarts found.
    const kind = tokens[j]?.text.toLowerCase();
    if (NOT_VARIABLE.has(kind)) {
      const alias = kind === 'alias';
      // `name ALIAS FOR variable;`: the variable may be a parameter, and the
      // name is not a keyword SQL reserves in any place.
      if (
        alias &&
        !(
          ['NO_KEYWORD', 'UNRESERVED_KEYWORD'].includes(
            tokens[i].keywordName
          ) &&
          tokens[j + 1]?.text.toLowerCase() === 'for' &&
          (identifier(tokens[j + 2]) !== undefined ||
            tokens[j + 2]?.tokenName === 'PARAM') &&
          tokens[j + 3]?.text === ';'
        )
      )
        return null;
      const target = alias ? identifier(tokens[j + 2]) : undefined;
      found.push({ name, line, type: null, initializer: null, alias, target });
      continue;
    }
    const first = j;
    while (
      j < tokens.length &&
      !DECLARATION_END.has(tokens[j].text.toLowerCase())
    )
      j += 1;
    const typeEnd = j;
    const type =
      j > first ? { start: tokens[first].start, end: tokens[j - 1].end } : null;
    if (tokens[j]?.text.toLowerCase() === 'not') {
      if (tokens[j + 1]?.text.toLowerCase() !== 'null') return null;
      j += 2;
    }
    if (tokens[j]?.text.toLowerCase() === 'collate') j += 2;
    const end = tokens[j]?.text.toLowerCase();
    let initializer = null;
    if (end !== ';') {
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
      initializer = sliceBytes(buffer, tokens[j].end, tokens[k].start);
    }
    found.push({ name, line, type, initializer, typeIndex: [first, typeEnd] });
  }
  return found;
}

// The parser has no catalog, so it cannot see the fields of a variable
// declared with a table's row type and rejects assignments to them. Declaring
// that variable as `record`, whose fields resolve at run time, changes no
// statement: only the type of each declaration of that name in a DECLARE
// section is replaced, and only when it is a type name with no comment in it.
// The caller checks that each `record` declaration is one the parser reads.
// Returns the new body, or null when no declaration can be retyped.
export function retypeAsRecord(body, message) {
  const word = UNKNOWN_FIELD.exec(message)?.[1];
  if (!word) return null;
  const all = scan(body);
  const comments = all.filter(isComment);
  const tokens = all.filter((token) => !isComment(token));
  const found = declarations(body, tokens);
  if (!found) return null;
  const buffer = Buffer.from(body, 'utf8');
  const spans = [];
  for (const { name, type, typeIndex } of found) {
    if (name !== word && name !== word.toLowerCase()) continue;
    if (!type) return null;
    const [first, end] = typeIndex;
    for (let j = first; j < end; j += 1)
      if (
        identifier(tokens[j]) === undefined &&
        !TYPE_PUNCTUATION.has(tokens[j].text) &&
        tokens[j].tokenName !== 'ICONST'
      )
        return null;
    if (comments.some((c) => c.start >= type.start && c.start < type.end))
      return null;
    if (!isTypeName(sliceBytes(buffer, type.start, type.end))) return null;
    spans.push(type);
  }
  if (spans.every((s) => /^record$/iu.test(sliceBytes(buffer, s.start, s.end))))
    return null;
  let result = '';
  let at = 0;
  // Spaces keep the type from joining a neighbouring word into one name.
  for (const { start, end } of spans) {
    result += `${sliceBytes(buffer, at, start)} record `;
    at = end;
  }
  return result + sliceBytes(buffer, at);
}

// What the parser leaves out of a parsed PL/pgSQL routine `func`, read from
// the DECLARE sections of its `body`: ALIAS declarations, which make no
// datum, and the initializers of variables declared `record`, which the
// parser drops. Returns { aliases, records, targets } or, when the declarations cannot
// be read, the reason. `aliases` names every declaration when one is an ALIAS;
// `records` holds the `record` declarations as [{ name, line, initializer }],
// and `targets` each ALIAS of a name as [name, target].
//
// The text reader is checked against the parse. Each block has one BEGIN, and
// PL/pgSQL takes no other: a `begin` token that opens no block is a name in
// SQL text, which could end a DECLARE section early to the reader. Every
// declaration the reader finds must be a datum the parser made on that line,
// so a DECLARE inside SQL text, which could start a section early, adds
// declarations that refuse the body. The `record` declarations must be
// exactly the parser's records, but for those a FOR loop over a bound cursor
// declares itself.
export function plDeclarations(body, func) {
  const key = (name, line) => `${line} ${name}`;
  const all = func.PLpgSQL_function?.datums ?? [];
  let blocks = 0;
  const queries = [];
  // The numbers of the datums a statement or cursor declares itself: FOR
  // loop variables and records, and cursor arguments.
  const implicit = new Set();
  JSON.stringify(func, (field, value) => {
    // A block PL/pgSQL adds around the routine's own has no line.
    if (field === 'PLpgSQL_stmt_block' && value.lineno !== undefined)
      blocks += 1;
    if (field === 'PLpgSQL_expr') queries.push(value.query ?? '');
    if (field === 'PLpgSQL_stmt_forc')
      implicit.add(value.var?.PLpgSQL_rec?.dno);
    // A simple CASE statement keeps its value in a variable of its own.
    if (field === 'PLpgSQL_stmt_case') implicit.add(value.t_varno);
    if (field === 'PLpgSQL_stmt_fori') {
      const loop = JSON.stringify(value.var);
      implicit.add(
        all.findIndex((d, i) => !implicit.has(i) && JSON.stringify(d) === loop)
      );
    }
    if (field === 'PLpgSQL_var' && value.cursor_explicit_argrow !== undefined)
      for (const { varno } of all[value.cursor_explicit_argrow]?.PLpgSQL_row
        ?.fields ?? [])
        implicit.add(varno);
    return value;
  });
  const datums = new Map();
  const records = [];
  all.forEach((datum, dno) => {
    const [[kind, { refname, lineno, isconst }]] = Object.entries(datum);
    // An exception handler declares the constants SQLSTATE and SQLERRM, and
    // a row stands for a list of INTO or FOR targets.
    if (
      lineno === undefined ||
      implicit.has(dno) ||
      kind === 'PLpgSQL_row' ||
      (kind === 'PLpgSQL_var' &&
        isconst &&
        ['sqlstate', 'sqlerrm'].includes(refname))
    )
      return;
    const at = key(refname, lineno);
    datums.set(at, (datums.get(at) ?? 0) + 1);
    if (kind === 'PLpgSQL_rec') records.push(at);
  });
  if (codeWordCount(body, 'begin') !== blocks) return 'block';
  // DECLARE is reserved in PL/pgSQL, so SQL text that names something
  // `declare` could start a DECLARE section to the reader.
  if (queries.some((query) => codeWordCount(query, 'declare') > 0))
    return 'declaration';
  const aliased = codeWordCount(body, 'alias') > 0;
  if (!aliased && records.length === 0)
    return { aliases: [], records: [], targets: [] };
  const tokens = scan(body).filter((token) => !isComment(token));
  // PostgreSQL's scanner must read the keywords the counts above read.
  const count = (word) =>
    tokens.filter((token) => token.text.toLowerCase() === word).length;
  if (count('begin') !== blocks) return 'block';
  if (count('alias') > 0 !== aliased) return 'declaration';
  const found = declarations(body, tokens);
  if (!found) return 'declaration';
  for (const { name, line, alias } of found) {
    if (alias) continue;
    const count = datums.get(key(name, line));
    if (!count) return 'declaration';
    datums.set(key(name, line), count - 1);
  }
  const buffer = Buffer.from(body, 'utf8');
  const declared = found.filter(
    ({ type }) =>
      type &&
      sliceBytes(buffer, type.start, type.end).toLowerCase() === 'record'
  );
  const sorted = (list) => JSON.stringify(list.sort());
  if (sorted(records) !== sorted(declared.map((d) => key(d.name, d.line))))
    return 'record declaration';
  return {
    aliases: aliased ? found.map(({ name }) => name) : [],
    targets: found
      .filter(({ target }) => target !== undefined)
      .map(({ name, target }) => [name, target]),
    records: declared.map(({ name, line, initializer }) => ({
      name,
      line,
      initializer,
    })),
  };
}

// Code taken from a string: with a backslash, its value depends on
// standard_conforming_strings unless it was dollar-quoted. `location` is the
// string's UTF-8 byte offset in `text` (its AS keyword when `afterAs`).
export function quotedSafely(value, text, location, afterAs = false) {
  if (!value.includes('\\')) return true;
  if (!Number.isInteger(location) || location < 0) return false;
  const found = stringAt(text, location, afterAs);
  return found?.dollar === true && found.value === value;
}

// PL/pgSQL reads an assignment as `target := query`, where the query may
// carry FROM and other clauses. With one `:=` or `=` replaced by a comma the
// text is a SELECT list that the parser lexes as PL/pgSQL does, so all of it
// is classified: the first operator after which the text parses with a
// variable reference first is the split. Returns that SELECT, or null.
export function assignmentAsSelect(query) {
  for (let i = query.indexOf('='); i !== -1; i = query.indexOf('=', i + 1)) {
    const at = query[i - 1] === ':' ? i - 1 : i;
    const select = `SELECT ${query.slice(0, at)} , ${query.slice(i + 1)}`;
    let tree;
    try {
      tree = readSql(select);
    } catch (error) {
      if (error instanceof SqlScanError) continue;
      throw error;
    }
    const stmts = tree.stmts ?? [];
    const targets = stmts.length === 1 && stmts[0].stmt.SelectStmt?.targetList;
    const first = targets?.[0]?.ResTarget;
    if (
      targets.length >= 2 &&
      first.name === undefined &&
      (first.val?.A_Indirection?.arg ?? first.val)?.ColumnRef
    )
      return select;
  }
  return null;
}
