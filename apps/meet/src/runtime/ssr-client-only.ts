import type { Plugin } from 'vite';
import { parseSync } from 'vite-plus';

/**
 * Never settles: the server never renders an `ssr: false` component. The
 * hoisted declaration goes after the module's last line, so the short name
 * is all that replaces a loader.
 */
const STUB_LOADER = '__ssrNever';
const STUB_DECLARATION =
  '\nfunction __ssrNever(){return new Promise(()=>{})}\n';

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: unknown;
}

const isNode = (value: unknown): value is Node =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Node).type === 'string';

function dynamicImportNames(body: Node[]) {
  const names = new Set<string>();
  for (const statement of body) {
    if (
      statement.type !== 'ImportDeclaration' ||
      (statement.source as { value?: unknown }).value !== 'next/dynamic'
    )
      continue;
    for (const specifier of statement.specifiers as Node[]) {
      if (specifier.type === 'ImportDefaultSpecifier')
        names.add((specifier.local as { name: string }).name);
    }
  }
  return names;
}

/** True only when the options end with a literal `ssr: false` and no spread. */
function disablesSsr(options: unknown) {
  if (!isNode(options) || options.type !== 'ObjectExpression') return false;
  let ssr: unknown;
  for (const property of options.properties as Node[]) {
    if (property.type !== 'Property' || property.computed) return false;
    const key = property.key as { name?: unknown; value?: unknown };
    if ((key.name ?? key.value) === 'ssr') ssr = property.value;
  }
  return (
    isNode(ssr) &&
    ssr.type === 'Literal' &&
    (ssr as { value?: unknown }).value === false
  );
}

/**
 * Same length with every line break in place, so positions after the loader
 * still map. The stub sits in the first run of blanks long enough for it;
 * blanks before an argument are valid syntax.
 */
function padded(source: string) {
  const blank = source.replace(/[^\n]/gu, ' ');
  const at = blank.indexOf(' '.repeat(STUB_LOADER.length));
  if (at < 0) return `${STUB_LOADER}${blank.replace(/ /gu, '')}`;
  return (
    blank.slice(0, at) + STUB_LOADER + blank.slice(at + STUB_LOADER.length)
  );
}

const BINDING_KEYS: Record<string, string[]> = {
  VariableDeclarator: ['id'],
  FunctionDeclaration: ['id', 'params'],
  FunctionExpression: ['id', 'params'],
  ArrowFunctionExpression: ['params'],
  ClassDeclaration: ['id'],
  CatchClause: ['param'],
};

/** Names declared anywhere in the module other than by its imports. */
function localBindings(body: Node[]) {
  const names = new Set<string>();
  const collect = (target: unknown) => {
    if (Array.isArray(target)) return target.forEach(collect);
    if (!isNode(target)) return;
    if (target.type === 'Identifier') names.add(target.name as string);
    else if (target.type === 'AssignmentPattern') collect(target.left);
    else if (target.type === 'RestElement') collect(target.argument);
    else if (target.type === 'ArrayPattern') collect(target.elements);
    else if (target.type === 'ObjectPattern')
      for (const property of target.properties as Node[])
        collect(property.type === 'RestElement' ? property : property.value);
  };
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!isNode(value)) return;
    for (const key of BINDING_KEYS[value.type] ?? []) collect(value[key]);
    for (const key in value)
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(value[key]);
  };
  visit(body);
  return names;
}

/**
 * Replaces the loader of every `dynamic(loader, { ssr: false })` call with a
 * stub, so the server bundle drops the component's import graph. The server
 * renders the `loading` fallback for these components without calling the
 * loader, so its output is unchanged.
 */
export function stubClientOnlyLoaders(code: string, filename: string) {
  if (!code.includes('next/dynamic') || code.includes(STUB_LOADER)) return null;
  const { program } = parseSync(filename, code);
  const body = program.body as unknown as Node[];
  const names = dynamicImportNames(body);
  if (names.size === 0) return null;
  // A shadowed name could be any function, so leave such a module alone.
  const shadowed = localBindings(body);
  if ([...names].some((name) => shadowed.has(name))) return null;

  const loaders: Node[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (!isNode(value)) return;
    const args = value.arguments as unknown[] | undefined;
    const callee = value.callee as { type?: string; name?: string } | undefined;
    const loader = args?.[0];
    if (
      value.type === 'CallExpression' &&
      callee?.type === 'Identifier' &&
      names.has(callee.name ?? '') &&
      isNode(loader) &&
      (loader.type === 'ArrowFunctionExpression' ||
        loader.type === 'FunctionExpression') &&
      disablesSsr(args?.[1])
    ) {
      loaders.push(loader);
      visit(args?.slice(1));
      return;
    }
    for (const key in value) {
      if (key !== 'type' && key !== 'start' && key !== 'end') visit(value[key]);
    }
  };
  visit(body);
  if (loaders.length === 0) return null;

  let output = '';
  let cursor = 0;
  for (const loader of loaders.sort((a, b) => a.start - b.start)) {
    output +=
      code.slice(cursor, loader.start) +
      padded(code.slice(loader.start, loader.end));
    cursor = loader.end;
  }
  return output + code.slice(cursor) + STUB_DECLARATION;
}

/** Applies {@link stubClientOnlyLoaders} to the server build only. */
export function stubClientOnlyModulesOnServer(): Plugin {
  return {
    name: 'meet:stub-client-only-modules-on-server',
    apply: 'build',
    enforce: 'pre',
    applyToEnvironment: (environment) => environment.name === 'ssr',
    transform(code, id) {
      const filename = id.split('?')[0] ?? id;
      if (
        !/\.[cm]?[jt]sx?$/u.test(filename) ||
        filename.includes('/node_modules/')
      )
        return null;
      const output = stubClientOnlyLoaders(code, filename);
      return output === null ? null : { code: output, map: null };
    },
  };
}
