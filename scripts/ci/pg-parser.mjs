// Loads the vendored libpg_query WebAssembly build: PostgreSQL 17's own
// grammar and PL/pgSQL compiler front end. Both files are checked against
// pinned SHA-256 digests before use, the glue code runs with a require that
// only reaches node: built-ins, and the module is instantiated from the
// verified bytes, so no install step or network access is involved.
// Provenance and update steps: vendor/libpg-query/README.md.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { compileFunction } from 'node:vm';

const VENDOR = new URL('./vendor/libpg-query/', import.meta.url);
export const PINNED_SHA256 = Object.freeze({
  'libpg-query.cjs':
    'dc04bcba7e4a3c8eb53de5be2714fe536fd1359a54561f768d5d83c309f78751',
  'libpg-query.wasm':
    '11aec8e1a6c21267c163580342ef27d4a20915f6eca38f1b14d79ecd02685d3f',
});
// libpg_query reports the server version whose grammar it carries.
export const PARSER_SERVER_VERSION = 170007;

export class SqlParseError extends Error {}

export function checkVendored(name, bytes) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (!Object.hasOwn(PINNED_SHA256, name) || digest !== PINNED_SHA256[name])
    throw new Error(`vendored ${name} does not match its pinned SHA-256`);
  return bytes;
}

const verified = (name) =>
  checkVendored(name, readFileSync(new URL(name, VENDOR)));

async function instantiate() {
  const glue = verified('libpg-query.cjs').toString('utf8');
  const wasm = await WebAssembly.compile(verified('libpg-query.wasm'));
  const builtinRequire = createRequire(import.meta.url);
  const restrictedRequire = (id) => {
    if (id !== 'node:fs' && id !== 'node:crypto')
      throw new Error(`glue may not load ${id}`);
    return builtinRequire(id);
  };
  const cjs = { exports: {} };
  compileFunction(glue, [
    'module',
    'exports',
    'require',
    '__dirname',
    '__filename',
  ])(
    cjs,
    cjs.exports,
    restrictedRequire,
    '/nonexistent',
    '/nonexistent/libpg-query.cjs'
  );
  return cjs.exports({
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(wasm, imports).then(receive);
      return {};
    },
    print() {},
    printErr() {},
  });
}

const wasm = await instantiate();

function withCString(text, fn) {
  if (typeof text !== 'string' || !text.isWellFormed() || text.includes('\0'))
    throw new SqlParseError('SQL must be well-formed text without NUL');
  const size = wasm.lengthBytesUTF8(text) + 1;
  const pointer = wasm._malloc(size);
  if (!pointer) throw new SqlParseError('parser out of memory');
  try {
    wasm.stringToUTF8(text, pointer, size);
    return fn(pointer);
  } finally {
    wasm._free(pointer);
  }
}

// Returns the raw parse tree. Statement locations are UTF-8 byte offsets.
export function parseSql(sql) {
  return withCString(sql, (pointer) => {
    const result = wasm._wasm_parse_query_raw(pointer);
    if (!result) throw new SqlParseError('parser out of memory');
    try {
      const tree = wasm.getValue(result, 'i32');
      const error = wasm.getValue(result + 8, 'i32');
      if (error) {
        const message = wasm.UTF8ToString(wasm.getValue(error, 'i32'));
        const cursor = wasm.getValue(error + 16, 'i32');
        throw new SqlParseError(
          cursor > 0 ? `${message} at byte ${cursor - 1}` : message
        );
      }
      if (!tree) throw new SqlParseError('parser returned no tree');
      const parsed = JSON.parse(wasm.UTF8ToString(tree));
      if (parsed.version !== PARSER_SERVER_VERSION)
        throw new Error(`unexpected parser version ${parsed.version}`);
      return parsed;
    } finally {
      wasm._wasm_free_parse_result(result);
    }
  });
}

// Compiles the PL/pgSQL routines in `sql` (CREATE FUNCTION or PROCEDURE text)
// into their statement trees. Embedded SQL stays as query text.
export function parsePlpgsql(sql) {
  return withCString(sql, (pointer) => {
    const result = wasm._wasm_parse_plpgsql(pointer);
    if (!result) throw new SqlParseError('parser out of memory');
    let text;
    try {
      text = wasm.UTF8ToString(result);
    } finally {
      wasm._wasm_free_string(result);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new SqlParseError(text.slice(0, 200) || 'PL/pgSQL parse failed');
    }
  });
}

// Splits `sql` into PostgreSQL tokens, comments included, with UTF-8 byte
// positions. The library cuts long token text short, so the result is
// checked against `sql`: every token must hold the bytes at its position and
// only whitespace may lie between tokens, or the scan fails.
export function scanSql(sql) {
  const tokens = withCString(sql, (pointer) => {
    const result = wasm._wasm_scan(pointer);
    if (!result) throw new SqlParseError('parser out of memory');
    let text;
    try {
      text = wasm.UTF8ToString(result);
    } finally {
      wasm._wasm_free_string(result);
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new SqlParseError(text.slice(0, 200) || 'scan failed');
    }
    if (parsed.version !== PARSER_SERVER_VERSION)
      throw new Error(`unexpected parser version ${parsed.version}`);
    return parsed.tokens ?? [];
  });
  const bytes = Buffer.from(sql, 'utf8');
  const gap = (from, to) =>
    /^[ \t\n\r\f\v]*$/u.test(bytes.subarray(from, to).toString('latin1'));
  let end = 0;
  for (const token of tokens) {
    if (
      !Number.isInteger(token.start) ||
      token.start < end ||
      token.end <= token.start ||
      token.end > bytes.length ||
      !gap(end, token.start) ||
      bytes.subarray(token.start, token.end).toString('utf8') !== token.text
    )
      throw new SqlParseError('scanner output does not match the text');
    end = token.end;
  }
  if (!gap(end, bytes.length))
    throw new SqlParseError('scanner output does not match the text');
  return tokens;
}
