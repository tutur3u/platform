/**
 * Literal-aware JavaScript/TypeScript source scanning for
 * scripts/check-csv-export-safety.js: import clauses, comment stripping and
 * binding extents. Strings, template literals and regex literals are skipped
 * so their contents cannot end a scope. This is a heuristic scanner, not a
 * parser; callers treat its results as best-effort signals.
 */
const IMPORT_PATTERN =
  /\b(?:(?:import|export)\s+(type\s+)?([^'"`;]*?)\s*from\s*|(?:import|require)\s*\(\s*)['"]([^'"]+)['"]/g;

function clauseParts(clause) {
  return clause
    .replace(/[{}]/g, ',')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

/** `type X` / `type X as Y` specifier; `type as Y` imports a value named `type`. */
function isTypePart(part) {
  return (
    /^type\s+\S/.test(part) && !/^type\s+as\s+[A-Za-z_$][\w$]*$/.test(part)
  );
}

/**
 * `{ index, typeOnly, clause, specifier }` for static imports, re-exports,
 * dynamic imports and `require` calls. `clause` is empty for the last two.
 * `typeOnly` covers `import type` and braces holding only `type` specifiers,
 * both erased at compile time.
 */
function imports(source) {
  return [...source.matchAll(IMPORT_PATTERN)].map((match) => {
    const clause = match[2] ?? '';
    const parts = clauseParts(clause);
    const typeSpecifiers =
      /^\{[^}]*\}$/.test(clause.trim()) &&
      parts.length > 0 &&
      parts.every(isTypePart);
    return {
      index: match.index,
      typeOnly: match[1] !== undefined || typeSpecifiers,
      clause,
      specifier: match[3],
    };
  });
}

/**
 * Imported binding entries of a clause as `[importedName, localName]`;
 * `values` leaves out `type` specifiers.
 */
function clauseEntries(clause, { values = false } = {}) {
  return clauseParts(clause)
    .filter((part) => !(values && isTypePart(part)))
    .map((part) => (isTypePart(part) ? part.replace(/^type\s+/, '') : part))
    .map((part) => {
      const [imported, local = imported] = part.split(/\s+as\s+/);
      return [imported.trim(), local.trim()];
    })
    .filter(([, local]) => /^[A-Za-z_$][\w$]*$/.test(local));
}

/**
 * `\u0061` / `\u{61}` escapes, identifier escapes or the same escapes in
 * strings, and `\x61` string escapes, when not preceded by a backslash.
 */
const NAME_ESCAPE =
  /(?<!\\)\\(?:x([\da-fA-F]{2})|u(?:([\da-fA-F]{4})|\{0*([\da-fA-F]{1,6})\}))/g;

/**
 * `source` with every `\xXX` / `\uXXXX` / `\u{...}` escape that spells a
 * word character (`[A-Za-z0-9_]`) decoded, so `utils.\u0061oa_to_sheet`
 * reads as `utils.aoa_to_sheet`, `utils['\x61oa_to_sheet']` as
 * `utils['aoa_to_sheet']` and `N\u0061N` as `NaN`. Escapes never decode to
 * a quote, slash, bracket or line break. A Unicode escape for `$` is
 * decoded unless followed by `{`, preserving template text such as `\u0024{`. Offsets
 * within a line shift.
 */
function decodeIdentifierEscapes(source) {
  return source.replace(NAME_ESCAPE, (escape, hex, short, long, offset) => {
    const point = Number.parseInt(hex ?? short ?? long, 16);
    if (point > 0x10ffff) return escape;
    if (point === 0x24 && hex === undefined) {
      return source[offset + escape.length] === '{' ? escape : '$';
    }
    const char = String.fromCodePoint(point);
    return /^\w$/.test(char) ? char : escape;
  });
}

/**
 * Work done by the scans, which the performance tests read to bound it:
 * `bindingLists` counts binding-list checks in `literalWords`. The counters
 * `typeArgSteps` and `valueOperandSteps` count characters visited.
 */
const scanCounts = { bindingLists: 0, typeArgSteps: 0, valueOperandSteps: 0 };

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REGEX_PREFIX =
  /(?:^|[(,=:[!&|?{};+\-*%<>~^]|\b(?:return|typeof|case|in|of|void|yield|await))\s*$/;

/** End index (exclusive) of the string/template/regex literal at `i`, or -1. */
function literalEnd(code, i) {
  const ch = code[i];
  if (ch === '`') return templateEnd(code, i);
  if (ch === '"' || ch === "'") {
    for (let j = i + 1; j < code.length; j += 1) {
      if (code[j] === '\\') j += 1;
      else if (code[j] === ch) return j + 1;
      else if (code[j] === '\n') return j;
    }
    return code.length;
  }
  const next = code[i + 1];
  if (ch !== '/' || next === '/' || next === '*') return -1;
  if (!REGEX_PREFIX.test(code.slice(Math.max(0, i - 12), i))) return -1;
  let inClass = false;
  for (let j = i + 1; j < code.length; j += 1) {
    const c = code[j];
    if (c === '\\') j += 1;
    else if (c === '\n') return -1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      let k = j + 1;
      while (/[a-z]/i.test(code[k] ?? '')) k += 1;
      return k;
    }
  }
  return -1;
}

/**
 * End index (exclusive) of the template literal opened at `start`. Nested
 * templates and `${...}` substitutions are tracked on an explicit stack, so
 * nesting depth is bounded by memory, not the call stack: each entry is -1
 * for template text or the open bracket depth of a substitution, which ends
 * when its depth returns to 0.
 */
function templateEnd(code, start) {
  const modes = [-1];
  for (let j = start + 1; j < code.length; j += 1) {
    const top = modes.length - 1;
    const c = code[j];
    if (modes[top] === -1) {
      if (c === '\\') j += 1;
      else if (c === '`') {
        modes.pop();
        if (modes.length === 0) return j + 1;
      } else if (code.startsWith('${', j)) {
        modes.push(1);
        j += 1;
      }
      continue;
    }
    if (c === '`') {
      modes.push(-1);
      continue;
    }
    const skip = Math.max(literalEnd(code, j), commentEnd(code, j));
    if (skip !== -1) {
      j = skip - 1;
      continue;
    }
    if ('([{'.includes(c)) modes[top] += 1;
    else if (')]}'.includes(c)) {
      modes[top] -= 1;
      if (modes[top] === 0) modes.pop();
    }
  }
  return code.length;
}

/** End index (exclusive) of the comment at `i`, or -1. */
function commentEnd(code, i) {
  if (code.startsWith('//', i)) {
    const newline = code.indexOf('\n', i);
    return newline === -1 ? code.length : newline;
  }
  if (code.startsWith('/*', i)) {
    const close = code.indexOf('*/', i + 2);
    return close === -1 ? code.length : close + 2;
  }
  return -1;
}

/** Index of the bracket closing the one at `open`. */
function closingIndex(code, open) {
  let depth = 0;
  for (let i = open; i < code.length; i += 1) {
    const skip = Math.max(literalEnd(code, i), commentEnd(code, i));
    if (skip !== -1) {
      i = skip - 1;
      continue;
    }
    if ('([{'.includes(code[i])) depth += 1;
    else if (')]}'.includes(code[i])) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return code.length;
}

/** `source` with comments blanked out; offsets and line numbers are kept. */
function stripComments(source) {
  let out = '';
  for (let i = 0; i < source.length; i += 1) {
    const literal = literalEnd(source, i);
    if (literal !== -1) {
      out += source.slice(i, literal);
      i = literal - 1;
      continue;
    }
    const comment = commentEnd(source, i);
    if (comment !== -1) {
      out += source.slice(i, comment).replace(/[^\n]/g, ' ');
      i = comment - 1;
      continue;
    }
    out += source[i];
  }
  return out;
}

/**
 * End of a binding's statement: the `;` (or closing bracket of an enclosing
 * scope) at depth 0, or a function declaration's closing body brace.
 */
function statementEnd(code, start, isFunction) {
  let depth = 0;
  for (let i = start; i < code.length; i += 1) {
    const skip = literalEnd(code, i);
    if (skip !== -1) {
      i = skip - 1;
      continue;
    }
    const c = code[i];
    if (c === '{' && depth === 0 && isFunction) {
      return closingIndex(code, i) + 1;
    }
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) {
      depth -= 1;
      if (depth < 0) return i;
    } else if (c === ';' && depth === 0) return i + 1;
  }
  return code.length;
}

/** `const`/`let`/`var`/`function` bindings of comment-free `code`. */
function bindings(code) {
  const pattern =
    /(?<![\w$.])(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)|function\s*\*?\s*([A-Za-z_$][\w$]*))/g;
  return [...code.matchAll(pattern)].map((match) => {
    const bodyStart = match.index + match[0].length;
    const end = statementEnd(code, bodyStart, match[2] !== undefined);
    return {
      name: match[1] ?? match[2],
      start: match.index,
      body: code.slice(bodyStart, end),
    };
  });
}

/**
 * Top-level argument texts of the call whose `(` is at `open`. Commas inside
 * brackets, strings, templates and regex literals do not split.
 */
function callArguments(code, open) {
  const end = closingIndex(code, open);
  const args = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < end; i += 1) {
    const skip = Math.max(literalEnd(code, i), commentEnd(code, i));
    if (skip !== -1) {
      i = skip - 1;
      continue;
    }
    const c = code[i];
    if ('([{'.includes(c)) depth += 1;
    else if (')]}'.includes(c)) depth -= 1;
    else if (c === ',' && depth === 0) {
      args.push(code.slice(start, i));
      start = i + 1;
    }
  }
  args.push(code.slice(start, end));
  return args;
}

/**
 * `code` with string and regex literals blanked, and template literals
 * without `${` substitutions; templates that interpolate are kept so their
 * expressions stay visible.
 */
function stripLiterals(code) {
  let out = '';
  for (let i = 0; i < code.length; i += 1) {
    const end = literalEnd(code, i);
    if (end === -1) {
      out += code[i];
      continue;
    }
    const literal = code.slice(i, end);
    out +=
      literal.startsWith('`') && literal.includes('${')
        ? literal
        : ' '.repeat(literal.length);
    i = end - 1;
  }
  return out;
}

/** Line starts of the last text `lineOf` read. */
let lineIndex = { source: undefined, starts: [] };

/** 1-based line of `index` in `source`, by binary search over line starts. */
function lineOf(source, index) {
  if (lineIndex.source !== source) {
    const starts = [0];
    for (
      let i = source.indexOf('\n');
      i !== -1;
      i = source.indexOf('\n', i + 1)
    ) {
      starts.push(i + 1);
    }
    lineIndex = { source, starts };
  }
  const { starts } = lineIndex;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= index) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

function mentionsAny(text, names) {
  for (const name of names) {
    if (new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(text)) {
      return true;
    }
  }
  return false;
}

module.exports = {
  bindings,
  callArguments,
  clauseEntries,
  closingIndex,
  commentEnd,
  decodeIdentifierEscapes,
  escapeRegExp,
  imports,
  lineOf,
  literalEnd,
  mentionsAny,
  scanCounts,
  statementEnd,
  stripComments,
  stripLiterals,
  templateEnd,
};
