// Per-method proof that a route is authorized by a registered guard. A route
// passes only when every HTTP method it exports is proven; anything this parser
// does not recognize stays a finding.
//
// It checks control flow only. It does not check that the resource the guard
// authorized is the one the handler reads, or inspect calls that are not awaited.
const {
  catchRefuses,
  errorNames,
  isDenialValue,
  isResolverRefusal,
  refusesNext,
} = require('./security-route-denial');
const registry = require('./security-route-guard-registry');
const {
  refusalCallsAreSynchronous,
} = require('./security-route-refusal-helpers');
const {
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
  statementAt,
} = require('./security-route-parse');
const { resolveModule } = require('./security-route-source');

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
// Awaited expressions allowed before the guard: they read the request or resolve
// the caller, and return no workspace data.
const PARAMS =
  /^(?:(?:context|ctx)\.)?params\b|^Promise\.resolve\(\s*(?:(?:context|ctx)\.)?params\s*\)/;
const RESOLVER_CALL =
  /^(?:(?:request|req)\s*(?:\.clone\(\))?\s*\.(?:json|text|formData)|file\.arrayBuffer|(?:connection|createClient|createAdminClient|createDynamicClient|resolveSessionAuthContext|resolveAuthenticatedSessionUser|resolveAppSessionUser|getSatelliteAppSessionUser|getAppSessionUser|normalizeWorkspaceId|normalizeWsId)\s*(?:<[^<>()]*>)?)\s*\(/;
// `.catch(() => null)` changes only the value of a failure.
const LITERAL_FALLBACK =
  /^\s*\.catch\s*\(\s*\(\s*\)\s*=>\s*(?:null|undefined|\(\s*\{\s*\}\s*\))\s*\)/;

// The whole awaited expression must be one of those: a chained call or a
// function argument could do any other work.
function isResolverExpression(code) {
  let end = PARAMS.exec(code)?.[0].length;
  if (!end) {
    const call = RESOLVER_CALL.exec(code);
    if (!call) return false;
    const open = call[0].length - 1;
    const close = closing(code, open);
    if (close < 0) return false;
    if (/=>|\bfunction\b|\bawait\b/.test(code.slice(open + 1, close))) {
      return false;
    }
    end = close + 1;
  }
  end += LITERAL_FALLBACK.exec(code.slice(end))?.[0].length ?? 0;
  return !/^\s*(?:\?\.|[.([])/.test(code.slice(end));
}

// True when `local` in this module is the registered guard of that name: it is
// imported, never rebound, and resolves to the same export of one of the guard's
// defining files.
function isRegistered(context, module, local, files) {
  const binding = imports(module).get(local);
  if (!binding || binding.imported !== local) return false;
  if (declaredLocally(module, local) || !onlyCalled(module, local))
    return false;
  let target = resolveModule(context.root, module.file, binding.specifier);
  let name = local;
  for (let depth = 0; target && depth < 4; depth++) {
    if (name === local && files.includes(target)) return true;
    let next = null;
    for (const entry of reexports(loadModule(context, target))) {
      const item = entry.names.find((candidate) => candidate.exported === name);
      if (item) next = { name: item.imported, specifier: entry.specifier };
    }
    if (!next) return false;
    name = next.name;
    target = resolveModule(context.root, target, next.specifier);
  }
  return false;
}

function registeredIn(context, module, local, table) {
  if (!Object.hasOwn(table, local)) return false;
  const files = table[local].files ?? table[local];
  return isRegistered(context, module, local, files);
}

function inNestedFunction(body, index) {
  return nesting(body, index).braces.some((brace) =>
    /(?:=>|\bfunction\b[^{}]*\))\s*$/.test(body.slice(0, brace))
  );
}

function awaitsOnlyResolvers(body, start, end) {
  for (const match of body.slice(start, end).matchAll(/\bawait\b\s*/g)) {
    const at = start + match.index;
    if (inNestedFunction(body, at)) continue;
    if (!isResolverExpression(body.slice(at + match[0].length))) return false;
  }
  return true;
}

// Nothing before `index` may await data or return a success response.
function preambleIsInert(context, module, body, index, depth) {
  if (!awaitsOnlyResolvers(body, 0, index)) return false;
  const before = body.slice(0, index);
  for (const match of before.matchAll(/\breturn\b/g)) {
    if (nesting(body, match.index).parens > 0) continue;
    const value = statementAt(body, match.index + 6).trim();
    if (!value || isDenialValue(value, errorNames(body))) continue;
    if (isResolverRefusal(body, match.index, value, isResolverExpression)) {
      continue;
    }
    if (isGuardedReturn(context, module, value, depth)) continue;
    return false;
  }
  return true;
}

// One declaration in the module, so a call by this name reaches it.
function boundOnce(module, name) {
  const declaration = new RegExp(
    `\\b(?:const|let|var|function|class)\\s+${escapeRegExp(name)}(?![\\w$])`,
    'g'
  );
  return [...module.code.matchAll(declaration)].length === 1;
}

// `return wrapper(...)`, or `return local(...)` where `local` is itself proven.
function isGuardedReturn(context, module, value, depth) {
  const call = new RegExp(`^(?:await\\s+)?(${NAME})\\s*(?:<[^()]*>)?\\(`).exec(
    value
  );
  if (!call) return false;
  const open = value.indexOf('(', call[0].length - 1);
  if (value.slice(closing(value, open) + 1).trim()) return false;
  if (registeredIn(context, module, call[1], registry.RETURNED_WRAPPERS)) {
    return true;
  }
  if (registeredIn(context, module, call[1], registry.RUN_WRAPPERS)) {
    const callback = lastArgument(value.slice(open + 1, closing(value, open)));
    return verifyExpression(context, module, callback, depth + 1);
  }
  return (
    boundOnce(module, call[1]) &&
    onlyCalled(module, call[1]) &&
    verifyLocal(context, module, call[1], depth + 1)
  );
}

// Guard result assigned at the top level (or only inside `try`) and refused by
// the statements that directly follow.
function enforcesGuardResult(context, module, body, depth) {
  const assignment = new RegExp(
    `\\bconst\\s+(${NAME})\\s*=\\s*await\\s+(${NAME})\\s*\\(`,
    'g'
  );
  for (const match of body.matchAll(assignment)) {
    const [, name, guard] = match;
    if (!registeredIn(context, module, guard, registry.RESULT_GUARDS)) continue;
    const { braces, parens } = nesting(body, match.index);
    if (parens) continue;
    const onlyTry = braces.every((brace) =>
      /(?:^|[;{}])\s*try\s*$/.test(body.slice(0, brace))
    );
    if (!onlyTry) continue;
    if (!braces.every((brace) => catchRefuses(body, brace))) continue;
    if (!preambleIsInert(context, module, body, match.index, depth)) continue;

    const start = match.index + match[0].length;
    const callEnd = closing(body, start - 1);
    if (callEnd < 0 || !awaitsOnlyResolvers(body, start, callEnd)) continue;
    const { denials } = registry.RESULT_GUARDS[guard];
    if (refusesNext(body, callEnd + 1, name, denials)) return true;
  }
  return false;
}

// Every return of the body hands the request to a registered wrapper or denies.
function returnsThroughWrapper(context, module, body, depth) {
  let wrapped = false;
  for (const match of body.matchAll(/\breturn\b/g)) {
    if (nesting(body, match.index).parens > 0) continue;
    const value = statementAt(body, match.index + 6).trim();
    if (isGuardedReturn(context, module, value, depth)) {
      wrapped = true;
      continue;
    }
    if (
      !isDenialValue(value, errorNames(body)) &&
      !isResolverRefusal(body, match.index, value, isResolverExpression)
    ) {
      return false;
    }
  }
  return wrapped && preambleIsInert(context, module, body, body.length, depth);
}

function verifyBody(context, module, body, depth) {
  if (body === null || depth > 4) return false;
  if (!refusalCallsAreSynchronous(context, module, body)) return false;
  return (
    enforcesGuardResult(context, module, body, depth) ||
    returnsThroughWrapper(context, module, body, depth)
  );
}

function verifyExpression(context, module, expression, depth) {
  if (depth > 4) return false;
  const value = expression.trim();
  if (new RegExp(`^${NAME}$`).test(value)) {
    return verifyLocal(context, module, value, depth + 1);
  }
  const member = new RegExp(`^(${NAME})\\.(${NAME})$`).exec(value);
  if (member) {
    const binding = imports(module).get(member[1]);
    if (binding?.imported !== '*') return false;
    return verifyImported(context, module, binding, member[2], depth);
  }
  const arrow = /^(?:async\s*)?\(/.exec(value);
  if (arrow) {
    const open = arrow[0].length - 1;
    const close = closing(value, open);
    const head = /^\s*(?::[^=]*?)?=>\s*/.exec(value.slice(close + 1));
    if (!head) return false;
    const rest = value.slice(close + 1 + head[0].length);
    if (rest.startsWith('{')) {
      return verifyBody(
        context,
        module,
        rest.slice(1, closing(rest, 0)),
        depth
      );
    }
    return isGuardedReturn(context, module, rest.trim(), depth);
  }
  const call = new RegExp(`^(${NAME})\\s*(<[\\s\\S]*?>)?\\s*\\(`).exec(value);
  if (!call) return false;
  const open = call[0].length - 1;
  if (value.slice(closing(value, open) + 1).trim()) return false;
  if (registeredIn(context, module, call[1], registry.BOUND_WRAPPERS)) {
    return true;
  }
  return false;
}

function verifyImported(context, module, binding, name, depth) {
  const target = resolveModule(context.root, module.file, binding.specifier);
  return Boolean(
    target &&
    verifyExport(context, loadModule(context, target), name, depth + 1)
  );
}

// A function or constant declared at the top level of the module, or imported.
function verifyLocal(context, module, name, depth) {
  if (depth > 4) return false;
  const key = `${module.file}#${name}`;
  if (context.visiting.has(key)) return false;
  context.visiting.add(key);
  try {
    const escaped = escapeRegExp(name);
    const declared = new RegExp(
      `^(?:export\\s+)?(?:async\\s+)?function\\s+${escaped}\\s*(?:<[^()]*>)?\\(`,
      'm'
    ).exec(module.code);
    if (declared) {
      const paren = declared.index + declared[0].length - 1;
      return verifyBody(
        context,
        module,
        functionBody(module.code, paren),
        depth
      );
    }
    const constant = new RegExp(
      `^(?:export\\s+)?const\\s+${escaped}\\s*(?::[^=]+)?=(?!>)\\s*`,
      'm'
    ).exec(module.code);
    if (constant) {
      const start = constant.index + constant[0].length;
      return verifyExpression(
        context,
        module,
        statementAt(module.code, start),
        depth
      );
    }
    const binding = imports(module).get(name);
    if (!binding || binding.imported === '*') return false;
    return verifyImported(context, module, binding, binding.imported, depth);
  } finally {
    context.visiting.delete(key);
  }
}

function verifyExport(context, module, name, depth) {
  if (depth > 4) return false;
  if (
    new RegExp(
      `^export\\s+(?:const\\s+|(?:async\\s+)?function\\s+)${name}(?![\\w$])`,
      'm'
    ).test(module.code)
  ) {
    return verifyLocal(context, module, name, depth);
  }
  for (const entry of reexports(module)) {
    const item = entry.names.find((candidate) => candidate.exported === name);
    if (item) {
      return verifyImported(context, module, entry, item.imported, depth);
    }
  }
  for (const list of module.code.matchAll(/^export\s*\{([^}]*)\}\s*;/gm)) {
    for (const part of list[1].split(',')) {
      const binding = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (binding && (binding[2] ?? binding[1]) === name) {
        return verifyLocal(context, module, binding[1], depth);
      }
    }
  }
  return false;
}

const KNOWN_EXPORT =
  /^export\s+(?:(?:async\s+)?function\s+[\w$]+|const\s+[\w$]+|type\b|interface\b|\{|\*\s*from\b)/;

// A method declared as a later declarator, as in `const a = 0, POST = handler`.
const LATER_DECLARATOR = new RegExp(
  `,\\s*(?:${METHODS.join('|')})\\s*(?:=(?![=>])|[:!])`,
  'g'
);

function atTopLevel(code, index) {
  const { braces, parens } = nesting(code, index);
  return !braces.length && !parens;
}

// HTTP method exports, or null when an export cannot be enumerated.
function exportedMethods(module) {
  for (const match of module.code.matchAll(LATER_DECLARATOR)) {
    if (atTopLevel(module.code, match.index)) return null;
  }
  for (const match of module.code.matchAll(/(?<![\w$.])export(?![\w$])/g)) {
    if (!atTopLevel(module.code, match.index)) continue;
    const lineStart = module.code.lastIndexOf('\n', match.index) + 1;
    if (lineStart !== match.index) return null;
    if (!KNOWN_EXPORT.test(module.code.slice(match.index))) return null;
  }
  const names = new Set();
  for (const match of module.code.matchAll(
    /^export\s+(?:const\s+|(?:async\s+)?function\s+)([\w$]+)/gm
  )) {
    names.add(match[1]);
  }
  for (const match of module.text.matchAll(
    /^export\s*(?:type\s*)?\{([^}]*)\}/gm
  )) {
    for (const part of match[1].split(',')) {
      if (!part.trim()) continue;
      // A quoted name can be any export, so it is not enumerable here.
      const named = /^(?:type\s+)?[\w$]+(?:\s+as\s+([\w$]+))?$/.exec(
        part.trim()
      );
      if (!named) return null;
      names.add(named[1] ?? part.trim().split(/\s+/).at(-1));
    }
  }
  if (reexports(module).some((entry) => entry.star)) return null;
  return [...names].filter((name) => METHODS.includes(name));
}

// The exported methods that are not proven, or null when the exports cannot be
// enumerated or hold no handler.
function unprovenMethods(root, file, source) {
  const context = { root, modules: new Map(), visiting: new Set() };
  const module = loadModule(context, file, source);
  const methods = exportedMethods(module);
  if (!methods?.some((method) => method !== 'OPTIONS')) return null;
  return methods.filter((method) => !verifyExport(context, module, method, 0));
}

function everyMethodIsGuarded(root, file, source) {
  return unprovenMethods(root, file, source)?.length === 0;
}

module.exports = { everyMethodIsGuarded, unprovenMethods };
