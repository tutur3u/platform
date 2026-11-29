import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const sourceDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(sourceDir, '../../../..');

const nodeBuiltins = new Set([
  ...builtinModules,
  ...builtinModules.map((name) => `node:${name}`),
]);

const forbiddenRuntimePattern =
  /^(?:node:|next(?:\/|$)|react(?:$|\/|-dom(?:\/|$)|-router(?:\/|$))|@cloudflare\/|cloudflare:|server-only$)/;

const runtimeGlobalsPattern =
  /\b(?:process|Buffer|window|document|__dirname|__filename)\b/;

/** Strips JS/TS comments so static specifier checks inspect executable code only. */
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/'))
        i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length && source[i] !== '\n') {
        const cur = source[i]!;
        out += cur;
        i += 1;
        if (cur === '\\' && i < source.length && source[i] !== '\n') {
          out += source[i]!;
          i += 1;
        } else if (cur === quote) {
          break;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractModuleSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const specifiers: string[] = [];
  const patterns = [
    /\b(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function findForbiddenSpecifiers(source: string): string[] {
  return extractModuleSpecifiers(source).filter(
    (specifier) =>
      nodeBuiltins.has(specifier) || forbiddenRuntimePattern.test(specifier)
  );
}

describe('wiki-core portable scanner boundaries', () => {
  it('keeps source/scan.ts dependency-free with no Node, Next, React, or runtime globals', () => {
    const scanSource = readFileSync(resolve(sourceDir, 'scan.ts'), 'utf8');
    const code = stripComments(scanSource);

    expect(extractModuleSpecifiers(scanSource)).toEqual([]);
    expect(findForbiddenSpecifiers(scanSource)).toEqual([]);
    expect(code).not.toMatch(/\brequire\s*\(/);
    expect(code).not.toMatch(/\bimport\s*\(/);
    expect(code).not.toMatch(runtimeGlobalsPattern);
  });

  it('keeps all portable wiki-core source modules free of Node, Next, React, and Cloudflare runtimes', () => {
    const portableModules = [
      'access.ts',
      'files.ts',
      'headings.ts',
      'hrefs.ts',
      'scan.ts',
      'schemas.ts',
      'text.ts',
      'wikilinks.ts',
    ];
    for (const file of portableModules) {
      const source = readFileSync(resolve(sourceDir, file), 'utf8');
      expect(findForbiddenSpecifiers(source), file).toEqual([]);
    }
  });

  it('keeps wiki-core/source/scan.ts approved in the SDK portable allowlist', () => {
    const portableBuild = readFileSync(
      resolve(repoRoot, 'packages/sdk/scripts/portable-build.cjs'),
      'utf8'
    );
    expect(portableBuild).toContain("'wiki-core/source/scan.ts'");
  });

  it('catches forbidden Node, Next, React, and Cloudflare specifiers in synthetic inputs', () => {
    const forbiddenSamples = [
      "import fs from 'node:fs';",
      "import path from 'path';",
      "import Link from 'next/link';",
      "import { useState } from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import { env } from 'cloudflare:workers';",
      "import 'server-only';",
      "const mod = require('crypto');",
      "const dyn = await import('next/navigation');",
    ];
    for (const sample of forbiddenSamples) {
      expect(findForbiddenSpecifiers(sample).length, sample).toBeGreaterThan(0);
    }
  });
});
