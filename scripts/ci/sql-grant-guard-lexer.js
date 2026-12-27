// A string literal right after AS (CREATE FUNCTION/PROCEDURE) or DO, with an
// optional E or U& prefix and optional DO LANGUAGE clause, is a routine body.
const ROUTINE_LITERAL =
  /(?:^|[^\w$"])(?:as|do(?:\s+language(?:\s+(?:[a-z_][\w$]*|"(?:[^"]|"")*"))?)?)\s*(?:e|u&)?$/i;

function countNewlinesInSlice(text, start, end) {
  let count = 0;
  let pos = text.indexOf('\n', start);
  while (pos !== -1 && pos < end) {
    count++;
    pos = text.indexOf('\n', pos + 1);
  }
  return count;
}

function blankSlice(text, start, end) {
  const len = end - start;
  if (len <= 0) return '';
  if (text.indexOf('\n', start) === -1 || text.indexOf('\n', start) >= end) {
    return ' '.repeat(len);
  }
  return text.slice(start, end).replace(/[^\n]/g, ' ');
}

function lexSql(sql) {
  const codeParts = [];
  let line = 1;
  let index = 0;
  let plainStart = 0;
  let semiPartIndex = -1;
  let semiOffset = -1;
  const comments = [];
  const bodies = [];
  const bodyLines = [];
  const bodyStarts = [];
  const configurations = [];
  // Quoted ('', E'', U&'') routine bodies are never decoded: each one is
  // recorded so the scanner refuses it instead of blanking executable code.
  const literalBodies = [];

  const pushCode = (chunk) => {
    if (!chunk) return;
    const semi = chunk.lastIndexOf(';');
    if (semi !== -1) {
      semiPartIndex = codeParts.length;
      semiOffset = semi;
    }
    codeParts.push(chunk);
  };

  const flushPlain = () => {
    if (index > plainStart) {
      pushCode(sql.slice(plainStart, index));
      plainStart = index;
    }
  };

  const emit = (end, keep) => {
    flushPlain();
    if (keep) {
      pushCode(sql.slice(index, end));
    } else {
      pushCode(blankSlice(sql, index, end));
    }
    line += countNewlinesInSlice(sql, index, end);
    index = end;
    plainStart = end;
  };

  const currentStatementPrefix = () => {
    flushPlain();
    if (semiPartIndex === -1) return codeParts.join('');
    const tail = codeParts[semiPartIndex].slice(semiOffset + 1);
    if (semiPartIndex === codeParts.length - 1) return tail;
    return tail + codeParts.slice(semiPartIndex + 1).join('');
  };

  const len = sql.length;
  while (index < len) {
    const char = sql[index];
    if (char === '-' && sql[index + 1] === '-') {
      const newline = sql.indexOf('\n', index + 2);
      const end = newline < 0 ? len : newline;
      comments.push({ line, start: index, text: sql.slice(index + 2, end) });
      emit(end, false);
    } else if (char === '/' && sql[index + 1] === '*') {
      let depth = 0;
      let cursor = index;
      while (cursor < len) {
        if (sql[cursor] === '/' && sql[cursor + 1] === '*') {
          depth++;
          cursor += 2;
        } else if (sql[cursor] === '*' && sql[cursor + 1] === '/') {
          depth--;
          cursor += 2;
          if (depth === 0) break;
        } else cursor++;
      }
      emit(cursor, false);
    } else if (char === "'") {
      const prev = sql[index - 1] ?? '';
      const prev2 = sql[index - 2] ?? '';
      const escapes = (prev === 'e' || prev === 'E') && !/[\w$]/.test(prev2);
      let cursor = index + 1;
      while (cursor < len) {
        if (escapes && sql[cursor] === '\\') cursor += 2;
        else if (sql[cursor] !== "'") cursor++;
        else if (sql[cursor + 1] === "'") cursor += 2;
        else {
          cursor++;
          break;
        }
      }
      const prefix = currentStatementPrefix();
      const pathLiteral =
        /\bset\s+(?:"search_path"|search_path)\s*(?:=|to)\s*(?:[a-z_][a-z0-9_]*\s*,\s*)*$/i.test(
          prefix
        );
      const literal = sql.slice(index + 1, cursor - 1);
      if (ROUTINE_LITERAL.test(prefix))
        literalBodies.push({ line, start: index });
      if (
        /\bset_config\s*\(\s*$/i.test(prefix) &&
        ['search_path', 'standard_conforming_strings'].includes(
          literal.toLowerCase()
        )
      )
        configurations.push({ name: literal.toLowerCase(), line });
      if (pathLiteral && /^[a-z_][a-z0-9_]*$/i.test(literal)) {
        flushPlain();
        pushCode(literal.padEnd(cursor - index, ' '));
        index = cursor;
        plainStart = cursor;
      } else emit(Math.min(cursor, len), false);
    } else if (
      char === '"' ||
      ((char === 'u' || char === 'U') &&
        sql[index + 1] === '&' &&
        sql[index + 2] === '"')
    ) {
      const unicode = char !== '"';
      let cursor = index + (unicode ? 3 : 1);
      while (cursor < len) {
        if (sql[cursor] !== '"') cursor++;
        else if (sql[cursor + 1] === '"') cursor += 2;
        else {
          cursor++;
          break;
        }
      }
      if (unicode) {
        const skipTrivia = (start) => {
          let pos = start;
          while (pos < len) {
            if (/\s/.test(sql[pos])) {
              pos++;
              continue;
            }
            if (sql[pos] === '-' && sql[pos + 1] === '-') {
              const end = sql.indexOf('\n', pos + 2);
              pos = end < 0 ? len : end + 1;
              continue;
            }
            if (sql[pos] !== '/' || sql[pos + 1] !== '*') break;
            let depth = 1;
            pos += 2;
            while (pos < len && depth) {
              if (sql[pos] === '/' && sql[pos + 1] === '*') {
                depth++;
                pos += 2;
              } else if (sql[pos] === '*' && sql[pos + 1] === '/') {
                depth--;
                pos += 2;
              } else pos++;
            }
          }
          return pos;
        };
        const keyword = skipTrivia(cursor);
        const literal = /^uescape\b/i.test(sql.slice(keyword, keyword + 16))
          ? skipTrivia(keyword + 7)
          : -1;
        const value =
          literal >= 0 ? /^'(.)'/.exec(sql.slice(literal, literal + 4)) : null;
        const clause = value
          ? [sql.slice(cursor, literal + value[0].length), value[1]]
          : null;
        if (clause) {
          flushPlain();
          const identifier = sql.slice(index, cursor);
          const escapeChar = clause[1];
          pushCode(
            identifier.slice(0, 3) +
              identifier.slice(3, -1).split(escapeChar).join('\\') +
              '"'
          );
          index = cursor;
          plainStart = cursor;
          emit(cursor + clause[0].length, false);
          continue;
        }
      }
      emit(Math.min(cursor, len), true);
    } else if (
      char === '$' &&
      !/[a-z0-9_$\u0080-\uffff]/i.test(sql[index - 1] ?? '')
    ) {
      const nextDollar = sql.indexOf('$', index + 1);
      const tag =
        nextDollar !== -1
          ? /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.exec(
              sql.slice(index, nextDollar + 1)
            )
          : null;
      if (tag) {
        const close = sql.indexOf(tag[0], index + tag[0].length);
        bodyLines.push(line);
        bodyStarts.push(index);
        bodies.push(sql.slice(index + tag[0].length, close < 0 ? len : close));
        emit(close < 0 ? len : close + tag[0].length, false);
      } else {
        index++;
      }
    } else {
      if (char === '\n') line++;
      index++;
    }
  }
  flushPlain();
  return {
    code: codeParts.join(''),
    comments,
    bodies,
    bodyLines,
    bodyStarts,
    configurations,
    literalBodies,
  };
}

function splitStatements(code) {
  const parts = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === '"') {
      if (quoted && code[i + 1] === '"') {
        i++;
        continue;
      }
      quoted = !quoted;
    }
    if (code[i] === ';' && !quoted) {
      parts.push(code.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(code.slice(start));
  return parts;
}
function foldSql(code) {
  if (!code.includes('"')) {
    return code.replace(/\s+/g, ' ').toLowerCase().trim();
  }
  return (code.match(/"(?:[^"]|"")*"|[^"\s]+|\s+/g) ?? [])
    .map((token, index, tokens) =>
      token.startsWith('"')
        ? (/[a-z0-9_]$/i.test(tokens[index - 1] ?? '') ? ' ' : '') + token
        : token.replace(/\s+/g, ' ').toLowerCase()
    )
    .join('')
    .trim();
}
function countNewlines(text) {
  return text.split('\n').length - 1;
}

// Splits lexed SQL into normalized (lowercase, single-spaced) statements.
function parseStatements(sql) {
  const lexed = lexSql(sql);
  const { code, comments } = lexed;
  const statements = [];
  let line = 1;
  let offset = 0;
  for (const part of splitStatements(code)) {
    const startLine = line + countNewlines(/^\s*/.exec(part)[0]);
    const body = part.trim();
    if (body) {
      const normalized =
        body.includes('u&"') || body.includes('U&"')
          ? body.replace(
              /u&"((?:[^"]|"")*)"(?:\s+uescape\s+'(.)')?/gi,
              (_, value, escapeChar = '\\') => {
                const escaped = escapeChar.replace(
                  /[.*+?^${}()|[\]\\]/g,
                  '\\$&'
                );
                const pattern = new RegExp(
                  `${escaped}(?:${escaped}|\\+([0-9a-f]{6})|([0-9a-f]{4}))`,
                  'gi'
                );
                return (
                  '"' +
                  value.replace(pattern, (match, six, four) => {
                    if (!six && !four) return escapeChar;
                    const point = parseInt(six || four, 16);
                    return point <= 0x10ffff
                      ? String.fromCodePoint(point)
                      : match;
                  }) +
                  '"'
                );
              }
            )
          : body;
      statements.push({
        text: foldSql(normalized),
        start: offset + part.indexOf(body),
        end: offset + part.length,
        startLine,
        endLine: line + countNewlines(part),
      });
    }
    line += countNewlines(part);
    offset += part.length + 1;
  }
  let stmtIdx = 0;
  const stmtCount = statements.length;
  for (const comment of comments) {
    while (stmtIdx < stmtCount && statements[stmtIdx].end < comment.start) {
      stmtIdx++;
    }
    const curr = stmtIdx < stmtCount ? statements[stmtIdx] : undefined;
    if (curr && comment.start >= curr.start && comment.start <= curr.end) {
      comment.statement = curr;
      continue;
    }
    const previous = stmtIdx > 0 ? statements[stmtIdx - 1] : undefined;
    if (previous?.endLine === comment.line) {
      comment.statement = previous;
    } else if (curr && curr.startLine === comment.line + 1) {
      comment.statement = curr;
    } else {
      comment.statement = undefined;
    }
  }
  return { statements, comments, lexed };
}

module.exports = { lexSql, parseStatements, splitStatements };
