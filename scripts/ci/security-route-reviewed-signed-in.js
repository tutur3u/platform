const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DAY_MS = 24 * 60 * 60 * 1000;
const SHA256 = /^[a-f0-9]{64}$/;
const REVIEW_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BRIDGE_PREFIX = '@tuturuuu/start-bridge/';

// Exact exported bridge subpaths equivalent to `next` / `next/*`. Only static
// top-level import/export module specifiers are normalized; every other byte
// stays exact.
const BRIDGE_TO_NEXT_SPECIFIERS = new Map([
  ['@tuturuuu/start-bridge/next', 'next'],
  ['@tuturuuu/start-bridge/next/headers', 'next/headers'],
  ['@tuturuuu/start-bridge/next/server', 'next/server'],
  ['@tuturuuu/start-bridge/next/cache', 'next/cache'],
  ['@tuturuuu/start-bridge/next/navigation', 'next/navigation'],
  ['@tuturuuu/start-bridge/next/link', 'next/link'],
  ['@tuturuuu/start-bridge/next/image', 'next/image'],
  ['@tuturuuu/start-bridge/next/dynamic', 'next/dynamic'],
  ['@tuturuuu/start-bridge/next/root-params', 'next/root-params'],
  ['@tuturuuu/start-bridge/next/font/google', 'next/font/google'],
  ['@tuturuuu/start-bridge/next/font/local', 'next/font/local'],
  ['@tuturuuu/start-bridge/rsc/navigation', 'next/navigation'],
]);

const REVIEWED_SIGNED_IN_ROUTES = {
  ...require('./security-route-reviewed-signed-in-ai'),
  ...require('./security-route-reviewed-signed-in-office-wiki-meet'),
  ...require('./security-route-reviewed-signed-in-web-access'),
  ...require('./security-route-reviewed-signed-in-web-workspaces'),
  ...require('./security-route-reviewed-signed-in-cli-start'),
  ...require('./security-route-reviewed-signed-in-satellites'),
};

function skipSpacesAndComments(source, index) {
  let i = index;
  let sawNewline = false;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      if (ch === '\n' || ch === '\r') sawNewline = true;
      i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const sliceEnd = end === -1 ? source.length : end + 2;
      if (
        source.slice(i, sliceEnd).includes('\n') ||
        source.slice(i, sliceEnd).includes('\r')
      ) {
        sawNewline = true;
      }
      i = sliceEnd;
      continue;
    }
    break;
  }
  return { index: i, sawNewline };
}

function readQuotedLiteral(source, start) {
  const quote = source[start];
  if (quote !== "'" && quote !== '"') return null;
  let i = start + 1;
  while (i < source.length && source[i] !== quote && source[i] !== '\n') {
    i += source[i] === '\\' ? 2 : 1;
  }
  if (source[i] !== quote) return null;
  return { value: source.slice(start + 1, i), start: start + 1, end: i };
}

function skipTemplateLiteral(source, start) {
  let i = start + 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '`') return i + 1;
    if (ch === '$' && source[i + 1] === '{') {
      i += 2;
      let exprBrace = 1;
      while (i < source.length && exprBrace > 0) {
        const inner = skipSpacesAndComments(source, i).index;
        if (inner >= source.length) return source.length;
        i = inner;
        const c = source[i];
        if (c === "'" || c === '"') {
          const lit = readQuotedLiteral(source, i);
          i = lit ? lit.end + 1 : i + 1;
        } else if (c === '`') {
          i = skipTemplateLiteral(source, i);
        } else if (c === '{') {
          exprBrace++;
          i++;
        } else if (c === '}') {
          exprBrace--;
          i++;
        } else {
          i++;
        }
      }
      continue;
    }
    i++;
  }
  return source.length;
}

function scanStaticClauseFrom(source, start, keyword) {
  let cursor = start;
  let clauseBrace = 0;
  let seenToken = false;
  while (cursor < source.length) {
    cursor = skipSpacesAndComments(source, cursor).index;
    if (cursor >= source.length) return -1;
    const c = source[cursor];
    if (c === '{') {
      if (clauseBrace > 0) return -1;
      clauseBrace++;
      seenToken = true;
      cursor++;
      continue;
    }
    if (c === '}') {
      if (clauseBrace === 0) return -1;
      clauseBrace--;
      cursor++;
      continue;
    }
    if (c === ',' || c === '*') {
      seenToken = true;
      cursor++;
      continue;
    }
    if (c === "'" || c === '"') {
      if (clauseBrace === 0) return -1;
      const lit = readQuotedLiteral(source, cursor);
      if (!lit) return -1;
      seenToken = true;
      cursor = lit.end + 1;
      continue;
    }
    const identMatch = /^[A-Za-z_$][\w$]*/.exec(source.slice(cursor));
    if (!identMatch) return -1;
    const word = identMatch[0];
    if (clauseBrace === 0 && word === 'from' && seenToken) {
      return cursor + word.length;
    }
    if (
      clauseBrace === 0 &&
      keyword === 'export' &&
      !seenToken &&
      /^(?:function|const|let|var|class|interface|enum|async|default)$/.test(
        word
      )
    ) {
      return -1;
    }
    seenToken = true;
    cursor += word.length;
  }
  return -1;
}

function normalizeBridgeImportSpecifiers(contents) {
  const source = Buffer.isBuffer(contents)
    ? contents.toString('utf8')
    : String(contents);
  if (!source.includes(BRIDGE_PREFIX)) return contents;

  const edits = [];
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let statementStart = true;
  let prevNonSpace = '';

  while (i < source.length) {
    const skipped = skipSpacesAndComments(source, i);
    i = skipped.index;
    if (i >= source.length) break;
    if (
      skipped.sawNewline &&
      braceDepth === 0 &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      prevNonSpace !== '.'
    ) {
      statementStart = true;
    }

    const ch = source[i];
    if (ch === "'" || ch === '"') {
      const lit = readQuotedLiteral(source, i);
      i = lit ? lit.end + 1 : i + 1;
      statementStart = false;
      prevNonSpace = ch;
      continue;
    }
    if (ch === '`') {
      i = skipTemplateLiteral(source, i);
      statementStart = false;
      prevNonSpace = '`';
      continue;
    }
    if (
      statementStart &&
      braceDepth === 0 &&
      parenDepth === 0 &&
      bracketDepth === 0 &&
      prevNonSpace !== '.' &&
      /^(?:import|export)\b/.test(source.slice(i))
    ) {
      const keyword = source.startsWith('import', i) ? 'import' : 'export';
      const cursor = skipSpacesAndComments(source, i + keyword.length).index;
      if (source[cursor] === '(' || source[cursor] === '.') {
        i = cursor;
        statementStart = false;
        prevNonSpace = 't';
        continue;
      }
      const directLit =
        keyword === 'import' ? readQuotedLiteral(source, cursor) : null;
      if (directLit) {
        const canonical = BRIDGE_TO_NEXT_SPECIFIERS.get(directLit.value);
        if (canonical) {
          edits.push({
            start: directLit.start,
            end: directLit.end,
            replacement: canonical,
          });
        }
        i = directLit.end + 1;
        statementStart = true;
        prevNonSpace = source[directLit.end];
        continue;
      }
      const foundFrom = scanStaticClauseFrom(source, cursor, keyword);
      if (foundFrom !== -1) {
        const specStart = skipSpacesAndComments(source, foundFrom).index;
        const lit = readQuotedLiteral(source, specStart);
        if (lit) {
          const canonical = BRIDGE_TO_NEXT_SPECIFIERS.get(lit.value);
          if (canonical) {
            edits.push({
              start: lit.start,
              end: lit.end,
              replacement: canonical,
            });
          }
          i = lit.end + 1;
          statementStart = true;
          prevNonSpace = source[lit.end];
          continue;
        }
      }
      i += keyword.length;
      statementStart = false;
      prevNonSpace = 't';
      continue;
    }

    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);

    statementStart =
      ch === ';' ||
      (ch === '}' &&
        braceDepth === 0 &&
        parenDepth === 0 &&
        bracketDepth === 0);
    prevNonSpace = ch;
    i++;
  }

  if (edits.length === 0) return contents;

  let normalized = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    normalized = `${normalized.slice(0, edit.start)}${edit.replacement}${normalized.slice(edit.end)}`;
  }
  return Buffer.isBuffer(contents)
    ? Buffer.from(normalized, 'utf8')
    : normalized;
}

function digest(contents) {
  return createHash('sha256')
    .update(normalizeBridgeImportSpecifiers(contents))
    .digest('hex');
}

function reviewDateIsCurrent(reviewBy, now) {
  if (typeof reviewBy !== 'string' || !REVIEW_DATE.test(reviewBy)) return false;
  const deadline = Date.parse(reviewBy);
  if (
    !Number.isFinite(deadline) ||
    new Date(deadline).toISOString().slice(0, 10) !== reviewBy
  ) {
    return false;
  }
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  return deadline >= today && deadline <= today + 30 * DAY_MS;
}

function matchesReviewedImport(root, route, file, expectedDigest) {
  if (
    file === route ||
    !file.split('/').every((part) => part && part !== '.' && part !== '..') ||
    /[\\:]/.test(file) ||
    typeof expectedDigest !== 'string' ||
    !SHA256.test(expectedDigest)
  ) {
    return false;
  }
  try {
    const contents = readRegularFile(path.join(root, file));
    return contents !== null && digest(contents) === expectedDigest;
  } catch {
    return false;
  }
}

// Opens the path once without following a final symlink, then checks and reads
// that same handle, so the file that is checked is the file that is hashed.
// O_NONBLOCK lets a FIFO open without waiting for a writer; fstat then rejects it.
function readRegularFile(absolute) {
  const fd = fs.openSync(
    absolute,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK
  );
  try {
    if (!fs.fstatSync(fd).isFile()) return null;
    return fs.readFileSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function matchesReviewedSignedIn(root, route, contents, entry, now) {
  return (
    typeof entry?.scope === 'string' &&
    Boolean(entry.scope.trim()) &&
    typeof entry.reviewer === 'string' &&
    Boolean(entry.reviewer.trim()) &&
    reviewDateIsCurrent(entry.review_by, now) &&
    entry.digest === digest(contents) &&
    entry.imports !== null &&
    typeof entry.imports === 'object' &&
    Object.getPrototypeOf(entry.imports) === Object.prototype &&
    Object.keys(entry.imports).length > 0 &&
    Object.entries(entry.imports).every(([file, expectedDigest]) =>
      matchesReviewedImport(root, route, file, expectedDigest)
    )
  );
}

module.exports = { digest, matchesReviewedSignedIn, REVIEWED_SIGNED_IN_ROUTES };
