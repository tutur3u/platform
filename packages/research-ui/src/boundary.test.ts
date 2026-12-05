import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// research-ui widgets take plain props and render; data access belongs to
// the caller's ports. No framework, runtime or data client may leak in, so
// the widgets embed in any app the project allows.
const SOURCE_ROOT = import.meta.dirname;
const FORBIDDEN_DEPENDENCIES: ReadonlyArray<{ name: string; pattern: RegExp }> =
  [
    { name: 'Next.js', pattern: /from\s+['"]next(?:\/[^'"]*)?['"]/u },
    { name: 'next-intl', pattern: /from\s+['"]next-intl/u },
    {
      name: 'TanStack Router or Start',
      pattern: /from\s+['"]@tanstack\/react-(?:router|start)/u,
    },
    { name: 'TanStack Query', pattern: /from\s+['"]@tanstack\/react-query/u },
    {
      name: 'Cloudflare runtime',
      pattern: /from\s+['"](?:cloudflare:|@cloudflare\/)/u,
    },
    {
      name: 'Research adapters',
      pattern:
        /@tuturuuu\/research-(?:cloudflare|pipeline)|research-core\/memory/u,
    },
    {
      name: 'Supabase or internal API',
      pattern: /@tuturuuu\/(?:supabase|internal-api)/u,
    },
    {
      name: 'network call',
      pattern: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource)\s*\(/u,
    },
    { name: 'beacon', pattern: /\bsendBeacon\b/u },
  ];

function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return /\.(?:ts|tsx)$/u.test(entry.name) &&
      !/\.test\.tsx?$/u.test(entry.name)
      ? [path]
      : [];
  });
}

export function findForbiddenDependencies(source: string): string[] {
  return FORBIDDEN_DEPENDENCIES.filter(({ pattern }) =>
    pattern.test(source)
  ).map(({ name }) => name);
}

describe('research-ui boundary', () => {
  const sources = listSources(SOURCE_ROOT);

  it('scans the widget sources', () => {
    expect(sources.some((path) => path.endsWith('review-card.tsx'))).toBe(true);
    expect(sources.some((path) => path.endsWith('path-map.tsx'))).toBe(true);
  });

  it('imports no framework, runtime, adapter or network client', () => {
    const findings = sources.flatMap((path) =>
      findForbiddenDependencies(readFileSync(path, 'utf8')).map(
        (name) => `${relative(SOURCE_ROOT, path)}: ${name}`
      )
    );
    expect(findings).toEqual([]);
  });

  it.each([
    ["import Link from 'next/link';"],
    ["import { useTranslations } from 'next-intl';"],
    ["import { Link } from '@tanstack/react-router';"],
    ["import { useQuery } from '@tanstack/react-query';"],
    ["import { env } from 'cloudflare:workers';"],
    ["import { D1ResearchStore } from '@tuturuuu/research-cloudflare';"],
    ["import { createClient } from '@tuturuuu/supabase/next/client';"],
    ["await fetch('/api/v1/research');"],
  ])('flags %s', (snippet) => {
    expect(findForbiddenDependencies(snippet)).not.toEqual([]);
  });
});
