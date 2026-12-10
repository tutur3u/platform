// Reads TypeScript well enough for the route scanner: nesting, statements,
// function bodies, imports and re-exports. It works on `codeOnly` output.
const fs = require('node:fs');
const path = require('node:path');
const { codeOnly } = require('./security-route-source');

const NAME = '[A-Za-z_$][\\w$]*';

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function closing(code, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === stack.at(-1)) {
      stack.pop();
      if (!stack.length) return i;
    }
  }
  return -1;
}

// Brace and parenthesis nesting at `index`, as the offsets of the open braces.
function nesting(code, index) {
  const braces = [];
  let parens = 0;
  for (let i = 0; i < index; i++) {
    if (code[i] === '{') braces.push(i);
    else if (code[i] === '}') braces.pop();
    else if (code[i] === '(') parens++;
    else if (code[i] === ')') parens--;
  }
  return { braces, parens };
}

// The expression or statement starting at `start`, up to its closing `;`.
function statementAt(code, start) {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if ('({['.includes(ch)) depth++;
    else if (')}]'.includes(ch)) {
      if (depth === 0) return code.slice(start, i);
      depth--;
    } else if (ch === ';' && depth === 0) return code.slice(start, i);
  }
  return code.slice(start);
}

function loadModule(context, file, provided) {
  if (!context.modules.has(file)) {
    const source =
      provided ?? fs.readFileSync(path.join(context.root, file), 'utf8');
    context.modules.set(file, {
      file,
      code: codeOnly(source, { namedLiterals: true }),
      text: codeOnly(source, { keepStrings: true }),
    });
  }
  return context.modules.get(file);
}

// `local name -> { imported, specifier }` for static value imports.
function imports(module) {
  if (module.imports) return module.imports;
  module.imports = new Map();
  const statement =
    /^[ \t]*import\s+(?!type\b)(?:(\*\s*as\s+[\w$]+)|\{([^}]*)\})\s*from\s*['"]([^'"]+)['"]/gm;
  for (const match of module.text.matchAll(statement)) {
    const [, namespace, named, specifier] = match;
    if (namespace) {
      const local = namespace.split(/\s+/).at(-1);
      module.imports.set(local, { imported: '*', specifier });
      continue;
    }
    for (const part of named.split(',')) {
      const binding = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (binding) {
        module.imports.set(binding[2] ?? binding[1], {
          imported: binding[1],
          specifier,
        });
      }
    }
  }
  return module.imports;
}

function reexports(module) {
  const statement =
    /^[ \t]*export\s*(?:(\*)|\{([^}]*)\})\s*from\s*['"]([^'"]+)['"]/gm;
  return [...module.text.matchAll(statement)].map((match) => ({
    star: Boolean(match[1]),
    names: (match[2] ?? '')
      .split(',')
      .map((part) => /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part))
      .filter(Boolean)
      .map((binding) => ({
        imported: binding[1],
        exported: binding[2] ?? binding[1],
      })),
    specifier: match[3],
  }));
}

function declaredLocally(module, name) {
  return new RegExp(
    `\\b(?:const|let|var|function|class)\\s+${escapeRegExp(name)}(?![\\w$])`
  ).test(module.code);
}

// Every use of `name` outside imports is a call or a `typeof`, so no parameter
// or destructured binding can stand in for the import.
function onlyCalled(module, name) {
  const code = module.code.replace(/^[ \t]*import\b[^;]*;/gm, '');
  const use = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`, 'g');
  return [...code.matchAll(use)].every((match) => {
    const before = code.slice(0, match.index);
    if (before.endsWith('.') && !before.endsWith('...')) return true;
    if (/\btypeof\s+$/.test(before)) return true;
    return /^\s*[(<]/.test(code.slice(match.index + name.length));
  });
}

// The body of the function whose parameter list opens at `paren`.
function functionBody(code, paren) {
  const end = closing(code, paren);
  if (end < 0) return null;
  let angle = 0;
  for (let i = end + 1; i < code.length; i++) {
    const ch = code[i];
    if (ch === '<') angle++;
    else if (ch === '>' && code[i - 1] !== '=') angle--;
    else if (ch === '{') {
      const close = closing(code, i);
      if (close < 0) return null;
      const before = code.slice(end + 1, i).trimEnd();
      if (angle === 0 && !/[:|&]$/.test(before)) {
        return code.slice(i + 1, close);
      }
      i = close;
    } else if (ch === ';' && angle === 0) return null;
  }
  return null;
}

function splitArguments(list) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if ('({['.includes(list[i])) depth++;
    else if (')}]'.includes(list[i])) depth--;
    else if (list[i] === ',' && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

function lastArgument(list) {
  return splitArguments(list).at(-1) ?? '';
}

module.exports = {
  NAME,
  closing,
  declaredLocally,
  escapeRegExp,
  functionBody,
  imports,
  lastArgument,
  loadModule,
  nesting,
  onlyCalled,
  reexports,
  splitArguments,
  statementAt,
};
