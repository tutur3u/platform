// `isDenialValue` trusts some calls as refusals because of their name. That holds
// only when the function behind the name is synchronous, so it cannot return
// data it had to await.
const {
  escapeRegExp,
  functionBody,
  imports,
  loadModule,
  reexports,
  statementAt,
} = require('./security-route-parse');
const { resolveModule } = require('./security-route-source');

// A bare call, not a method such as `request.json()`.
const NAMED_REFUSAL =
  /(?<![\w$.]|\bfunction\s)((?:[\w$]*(?:ErrorResponse|DeniedResponse))|errorResponse|jsonError|forbidden|unauthorized|notFound|respond|fail|json)\s*(?:<[^()]*>)?\(/g;
// These only throw.
const FRAMEWORK_MODULES = new Set([
  'next/navigation',
  '@tuturuuu/start-bridge/next/navigation',
  '@tuturuuu/start-bridge/rsc/navigation',
]);
const DOES_ASYNC_WORK = /\b(?:async|await)\b|\.then\s*\(/;

// Whether each declaration of `name` in the module is a synchronous function:
// null when the module declares none.
function declaredSynchronous(module, name) {
  const escaped = escapeRegExp(name);
  const results = [];
  const declaration = new RegExp(
    `(\\basync\\s+)?\\bfunction\\s+${escaped}\\s*(?:<[^()]*>)?\\(`,
    'g'
  );
  for (const match of module.code.matchAll(declaration)) {
    const body = functionBody(module.code, match.index + match[0].length - 1);
    results.push(!match[1] && body !== null && !DOES_ASYNC_WORK.test(body));
  }
  const constant = new RegExp(
    `\\b(?:const|let|var)\\s+${escaped}\\s*(?::[^=]+)?=(?!>)\\s*`,
    'g'
  );
  for (const match of module.code.matchAll(constant)) {
    const value = statementAt(module.code, match.index + match[0].length);
    results.push(
      /^(?:function\b|\(|<|[\w$]+\s*=>)/.test(value) &&
        !DOES_ASYNC_WORK.test(value)
    );
  }
  return results.length ? results.every(Boolean) : null;
}

function isSynchronous(context, module, name, depth = 0) {
  const declared = declaredSynchronous(module, name);
  if (declared !== null) return declared;
  let next = imports(module).get(name);
  for (const entry of next ? [] : reexports(module)) {
    const item = entry.names.find((candidate) => candidate.exported === name);
    if (item) next = { imported: item.imported, specifier: entry.specifier };
  }
  if (!next || depth > 4) return false;
  if (FRAMEWORK_MODULES.has(next.specifier)) return true;
  const target = resolveModule(context.root, module.file, next.specifier);
  return Boolean(
    target &&
    isSynchronous(
      context,
      loadModule(context, target),
      next.imported,
      depth + 1
    )
  );
}

function refusalCallsAreSynchronous(context, module, body) {
  return [...body.matchAll(NAMED_REFUSAL)].every((match) =>
    isSynchronous(context, module, match[1])
  );
}

module.exports = { refusalCallsAreSynchronous };
