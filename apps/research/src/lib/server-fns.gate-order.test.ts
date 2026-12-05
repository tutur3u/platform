import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  GATED_SERVER_FUNCTIONS,
  LANDING_SERVER_FUNCTIONS,
  PUBLIC_SERVER_FUNCTIONS,
} from './testing/server-fn-classes';

const SRC = new URL('..', import.meta.url).pathname;
const SERVER_FNS = join(SRC, 'lib/server-fns.ts');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/u.test(entry.name) && !/\.test\.tsx?$/u.test(entry.name)
      ? [path]
      : [];
  });
}

/** Each `export const <name> = createServerFn(...)` with its handler body. */
export function serverFunctionHandlers(source: string) {
  const starts = [
    ...source.matchAll(/export const (\w+) = createServerFn\(/gu),
  ].map((match) => ({ name: match[1]!, index: match.index }));
  return starts.map(({ name, index }, i) => {
    const end = starts[i + 1]?.index ?? source.length;
    const chunk = source.slice(index, end);
    const open = chunk.indexOf('.handler(');
    const arrow = open < 0 ? -1 : chunk.indexOf('=>', open);
    const brace = arrow < 0 ? -1 : chunk.indexOf('{', arrow);
    return { name, body: brace < 0 ? '' : blockBody(chunk, brace) };
  });
}

/** The text inside the brace block opening at `open`. */
function blockBody(text: string, open: number) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** The first statement of a handler body, whitespace collapsed. */
function firstStatement(body: string) {
  return body.trim().split(';')[0]!.replace(/\s+/gu, ' ');
}

describe('server function gate order', () => {
  const source = readFileSync(SERVER_FNS, 'utf8');
  const handlers = serverFunctionHandlers(source);

  it('declares server functions only in lib/server-fns.ts', () => {
    const elsewhere = sourceFiles(SRC)
      .filter((file) => file !== SERVER_FNS)
      .filter((file) =>
        /\bcreateServerFn\s*\(/u.test(readFileSync(file, 'utf8'))
      )
      .map((file) => relative(SRC, file));
    expect(elsewhere).toEqual([]);
  });

  it('finds every server function declared in the file', () => {
    const declared = source.match(/\bcreateServerFn\s*\(/gu)?.length ?? 0;
    expect(handlers.map(({ name }) => name)).toHaveLength(declared);
    expect(handlers.map(({ name }) => name).sort()).toEqual(
      [
        ...Object.keys(GATED_SERVER_FUNCTIONS),
        ...Object.keys(PUBLIC_SERVER_FUNCTIONS),
        ...LANDING_SERVER_FUNCTIONS,
      ].sort()
    );
  });

  it.each(Object.keys(GATED_SERVER_FUNCTIONS))(
    '%s runs requireAccess before any other work',
    (name) => {
      const handler = handlers.find((entry) => entry.name === name);
      expect(handler, `${name} is not declared in server-fns.ts`).toBeDefined();
      expect(firstStatement(handler!.body)).toMatch(
        /^const \{ [\w, ]+ \} = await requireAccess\(data\.wsId\)$/u
      );
    }
  );

  it.each(LANDING_SERVER_FUNCTIONS)(
    '%s reads the verified actor first and checks access per candidate',
    (name) => {
      const handler = handlers.find((entry) => entry.name === name);
      expect(handler).toBeDefined();
      expect(handler!.body).toMatch(
        /const user = await readResearchUser\(\);\s*if \(!user\) return SIGNED_OUT;/u
      );
      expect(handler!.body).toMatch(
        /isAllowed: async \(candidate\) =>\s*\(await readResearchAccess\(candidate, user\)\)\.access\.kind === 'allowed'/u
      );
    }
  );

  it.each(Object.keys(PUBLIC_SERVER_FUNCTIONS))(
    '%s touches no session or workspace',
    (name) => {
      const handler = handlers.find((entry) => entry.name === name);
      expect(handler).toBeDefined();
      expect(handler!.body).not.toMatch(
        /access\.server|readResearch|requireAccess|getWorkspace/u
      );
    }
  );

  it('finds a handler that skips requireAccess', () => {
    const skipped = serverFunctionHandlers(
      [
        "export const loadLeak = createServerFn({ method: 'GET' })",
        '  .validator(workspaceInput)',
        '  .handler(async ({ data }) => {',
        '    const rows = await stubResearchAdapter.listProjects(data.wsId);',
        '    await requireAccess(data.wsId);',
        '    return rows;',
        '  });',
      ].join('\n')
    );
    expect(firstStatement(skipped[0]!.body)).not.toMatch(/requireAccess/u);
  });
});
