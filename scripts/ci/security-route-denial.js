// Recognizes code that refuses a request: a 4xx/5xx response, the guard's own
// refusal, or a throw. Anything else counts as letting the request through.
const {
  closing,
  escapeRegExp,
  nesting,
  splitArguments,
  statementAt,
} = require('./security-route-parse');

const DENIAL_CONDITIONS = {
  ok: (name) => `!\\s*${name}\\.ok`,
  notOk: (name) => `!\\s*${name}\\.ok`,
  errorIn: (name) => `(?:__lit_error\\s+in\\s+${name}|${name}\\.error)`,
  error: (name) => `${name}\\.error`,
  falsy: (name) => `!\\s*${name}`,
  refusal: (name) => `${name}`,
  instance: (name) => `${name}\\s+instanceof\\s+(?:Next)?Response`,
};

// A literal error status, or a choice between two of them.
const ERROR_STATUS =
  /\bstatus\s*:\s*(?:[45]\d\d|[^,{}?:]+\?\s*[45]\d\d\s*:\s*[45]\d\d)\s*(?=[,}])/;
const RESPONSE_CALL =
  /^(?:new\s+(?:Next)?Response|(?:Next)?Response\.json|json|respond)\s*(?:<[^()]*>)?\s*\(/;
const REFUSAL_HELPER =
  /^(?:[\w$]*(?:ErrorResponse|DeniedResponse)|errorResponse|jsonError|forbidden|unauthorized|notFound)\s*\(/;

// Identifiers a refusal may mention besides object keys and the error objects in
// scope. Anything else could put data into a 4xx response.
const PLAIN_WORDS =
  /^(?:true|false|null|undefined|new|instanceof|z|String|[A-Z]\w*Error|Error|[A-Z][A-Z0-9_]*|__lit_\w+|\w*(?:[Hh]eaders|HEADERS|[Nn]oStore))$/;

function carriesOnly(list, roots) {
  const code = list.replace(/\.\.\./g, ' ');
  for (const match of code.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)) {
    const word = match[0];
    if (roots.has(word) || PLAIN_WORDS.test(word)) continue;
    const isKey =
      /[{,]\s*$/.test(code.slice(0, match.index)) &&
      /^\s*:/.test(code.slice(match.index + word.length));
    if (!isKey) return false;
  }
  return true;
}

// Caught errors and schema validation results: what a refusal may describe.
function errorNames(body) {
  const found = body.matchAll(
    /\bcatch\s*\(\s*([\w$]+)|\bconst\s+([\w$]+)\s*=\s*[\w$.]+\.safeParse\s*\(/g
  );
  return new Set([...found].map((match) => match[1] ?? match[2]));
}

// The argument list of `text` when `text` is exactly one call matching `callee`.
function wholeCall(text, callee) {
  const call = callee.exec(text);
  if (!call) return null;
  const open = call[0].length - 1;
  return closing(text, open) === text.length - 1
    ? text.slice(open + 1, -1)
    : null;
}

// The status must be in the response's init argument: a `status` field in the
// body leaves the response at 200.
function isErrorResponse(text, roots) {
  const list = wholeCall(text, RESPONSE_CALL);
  if (list === null || !carriesOnly(list, roots)) return false;
  const init = splitArguments(list)[1] ?? '';
  return (
    /^[45]\d\d$/.test(init) || (init.startsWith('{') && ERROR_STATUS.test(init))
  );
}

// `name` is the guard result, whose own refusal may be returned. Any other
// refusal may mention only `name` and `roots`.
function isDenialValue(value, roots, name) {
  const text = value.trim();
  if (
    name &&
    new RegExp(`^${escapeRegExp(name)}(?:\\.(?:response|error))?$`).test(text)
  ) {
    return true;
  }
  const allowed = new Set(name ? [...roots, name] : roots);
  if (isErrorResponse(text, allowed)) return true;
  if (/^fail\s*\(\s*[45]\d\d\s*\)$/.test(text)) return true;
  const helper = wholeCall(text, REFUSAL_HELPER);
  return helper !== null && carriesOnly(helper, allowed);
}

function startsStatement(code, index) {
  const before = code.slice(0, index).trimEnd();
  return !before || /[;{}]$/.test(before);
}

// Every path through the block refuses: nothing is awaited, every `return`
// refuses, and the block has an unconditional `return` or `throw` of its own.
function blockDenies(block, roots, name) {
  if (/\bawait\b/.test(block)) return false;
  let ends = false;
  for (const match of block.matchAll(/\b(return|throw)\b/g)) {
    const value = statementAt(block, match.index + match[0].length);
    if (match[1] === 'return' && !isDenialValue(value, roots, name)) {
      return false;
    }
    const { braces, parens } = nesting(block, match.index);
    if (!braces.length && !parens && startsStatement(block, match.index)) {
      ends = true;
    }
  }
  return ends;
}

// The index after the `if` branch starting at `start` when it refuses, else -1.
function refusingBranchEnd(code, start, roots, name) {
  const at = start + /^\s*/.exec(code.slice(start))[0].length;
  if (code[at] === '{') {
    const end = closing(code, at);
    if (end < 0) return -1;
    return blockDenies(code.slice(at + 1, end), roots, name) ? end + 1 : -1;
  }
  const statement = statementAt(code, at);
  const end = at + statement.length;
  if (code[end] !== ';' || !/^(?:return|throw)\b/.test(statement)) return -1;
  return blockDenies(statement, roots, name) ? end + 1 : -1;
}

// The statements directly after the guard call must be `if`s on its result that
// each refuse, up to and including the registered denial test.
function refusesNext(code, afterCall, name, denials) {
  const roots = errorNames(code);
  const semicolon = /^\s*;/.exec(code.slice(afterCall));
  if (!semicolon) return false;
  const escaped = escapeRegExp(name);
  const denial = new RegExp(
    `^(?:${denials.map((kind) => DENIAL_CONDITIONS[kind](escaped)).join('|')})$`
  );
  const mentions = new RegExp(`(?<![\\w$.])${escaped}(?![\\w$])`);
  let at = afterCall + semicolon[0].length;
  for (;;) {
    const statement = /^\s*if\s*\(/.exec(code.slice(at));
    if (!statement) return false;
    const open = at + statement[0].length - 1;
    const close = closing(code, open);
    const condition = code.slice(open + 1, close).trim();
    if (!mentions.test(condition) || /\bawait\b/.test(condition)) return false;
    const end = refusingBranchEnd(code, close + 1, roots, name);
    if (end < 0) return false;
    if (denial.test(condition)) return true;
    at = end;
  }
}

// A `try` around the guard must refuse on a throw. A `finally` also runs on the
// denied paths, so it is not accepted.
function catchRefuses(body, tryBrace) {
  const end = closing(body, tryBrace);
  const handler = /^\s*catch\s*(?:\([^)]*\))?\s*\{/.exec(body.slice(end + 1));
  if (!handler) return false;
  const open = end + handler[0].length;
  const close = closing(body, open);
  if (/^\s*finally\b/.test(body.slice(close + 1))) return false;
  return blockDenies(body.slice(open + 1, close), errorNames(body));
}

// `if (!auth.ok) return auth.response;` ahead of the guard, where `auth` comes
// from a call that only resolves the caller.
function isResolverRefusal(body, index, value, isResolver) {
  const result = /^([\w$]+)\.(?:response|error)$/.exec(value);
  if (!result) return false;
  const name = escapeRegExp(result[1]);
  const failed = `(?:!\\s*${name}\\.ok|__lit_(?:error|response)\\s+in\\s+${name}|${name}\\.error)`;
  const before = body.slice(0, index);
  if (!new RegExp(`\\bif\\s*\\(\\s*${failed}\\s*\\)\\s*\\{?\\s*$`).test(before))
    return false;
  const assigned = new RegExp(`\\bconst\\s+${name}\\s*=\\s*await\\s+`).exec(
    before
  );
  return Boolean(
    assigned && isResolver(before.slice(assigned.index + assigned[0].length))
  );
}

module.exports = {
  catchRefuses,
  errorNames,
  isDenialValue,
  isResolverRefusal,
  refusesNext,
};
