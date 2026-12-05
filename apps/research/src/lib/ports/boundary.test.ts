import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Hold M1: the Research screens reach data only through typed ports with
// in-memory fixture adapters. Nothing in the app may write to a server, and
// no port input may carry an owner workspace: a real adapter resolves the
// project's owner from the store, never from the request.
const SRC = join(import.meta.dirname, '..', '..');
const PORT_TYPES = join(import.meta.dirname, 'types.ts');

function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return /\.tsx?$/u.test(entry.name) &&
      !/\.test\.tsx?$/u.test(entry.name) &&
      entry.name !== 'routeTree.gen.ts'
      ? [path]
      : [];
  });
}

const WRITE_PATHS: ReadonlyArray<{ name: string; pattern: RegExp }> = [
  {
    name: 'server function that is not GET',
    pattern: /createServerFn\s*\(\s*(?!\{\s*method:\s*'GET'\s*\})/u,
  },
  {
    name: 'network call',
    pattern:
      /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(|\bsendBeacon\b/u,
  },
  {
    name: 'Research data adapter',
    pattern:
      /@tuturuuu\/research-(?:cloudflare|pipeline)|research-core\/memory|D1ResearchStore/u,
  },
];

export function findWritePaths(source: string): string[] {
  return WRITE_PATHS.filter(({ pattern }) => pattern.test(source)).map(
    ({ name }) => name
  );
}

export function findOwnerParameters(source: string): string[] {
  return source.match(/\b(?:owner\w*|ws(?:Id)?|workspace\w*)\??\s*:/giu) ?? [];
}

describe('Research data boundary', () => {
  const sources = listSources(SRC);

  it('scans the app sources', () => {
    expect(
      sources.some((path) => path.endsWith('lib/ports/fixture-ports.ts'))
    ).toBe(true);
    expect(sources.some((path) => path.endsWith('lib/server-fns.ts'))).toBe(
      true
    );
  });

  it('has no write path: GET server functions only, no network, no adapters', () => {
    const findings = sources.flatMap((path) =>
      findWritePaths(readFileSync(path, 'utf8')).map(
        (name) => `${relative(SRC, path)}: ${name}`
      )
    );
    expect(findings).toEqual([]);
  });

  it('takes no owner workspace in any port input', () => {
    expect(findOwnerParameters(readFileSync(PORT_TYPES, 'utf8'))).toEqual([]);
  });

  it.each([
    ["createServerFn({ method: 'POST' })"],
    ['createServerFn()'],
    ["await fetch('/api/v1/research')"],
    ["import { D1ResearchStore } from '@tuturuuu/research-cloudflare';"],
  ])('flags %s', (snippet) => {
    expect(findWritePaths(snippet)).not.toEqual([]);
  });

  it.each([
    ['interface X { ownerWorkspaceId: string }'],
    ['interface X { wsId?: string }'],
    ['interface X { workspaceId: string }'],
  ])('flags owner parameter %s', (snippet) => {
    expect(findOwnerParameters(snippet)).not.toEqual([]);
  });

  it('accepts the GET server functions the app has', () => {
    expect(findWritePaths("createServerFn({ method: 'GET' })")).toEqual([]);
  });
});
