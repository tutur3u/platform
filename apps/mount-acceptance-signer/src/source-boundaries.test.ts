import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = new URL('.', import.meta.url).pathname;
const SOURCE = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
const TEST = /\.test\.(?:[cm]?[jt]s|[jt]sx)$/u;

/** Every non-test source file the Worker bundle can reach. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === '__tests__' ? [] : sourceFiles(path);
    }
    return SOURCE.test(entry.name) && !TEST.test(entry.name) ? [path] : [];
  });
}

/** Outbound I/O, provider clients, test fixtures and ambient environments. */
const FORBIDDEN: readonly [string, RegExp][] = [
  ['fetch call', /(?:\bawait\s+|\breturn\s+|[=(,]\s*)fetch\s*\(|\.fetch\s*\(/u],
  ['sockets', /cloudflare:sockets|\bconnect\s*\(/u],
  ['XMLHttpRequest or WebSocket', /XMLHttpRequest|WebSocket/u],
  [
    'queues or schedules',
    /\bqueue\s*\(|\bscheduled\s*\(|\.send\s*\(|\.sendBatch\s*\(/u,
  ],
  ['alarms', /\bsetAlarm\b|\balarm\s*\(/u],
  ['provider endpoints', /api\.cloudflare\.com|api\.github\.com/u],
  [
    'test fixtures',
    /(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"`]\.{1,2}\/(?:[^'"`\n]*\/)?__tests__(?:\/|['"`])/u,
  ],
  ['process environment', /\bprocess\.env\b/u],
  ['node built-ins', /from\s+['"]node:/u],
  [
    'secret or key logging',
    /console\.\w+\([^)]*(?:KEY|key|secret|body|signature)/u,
  ],
];

describe('signer source boundaries', () => {
  const files = sourceFiles(SRC);

  it('finds the Worker sources', () => {
    expect(files.map((file) => relative(SRC, file))).toContain('worker.ts');
  });

  it.each(FORBIDDEN)('never uses %s', (_name, pattern) => {
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), relative(SRC, file)).not.toMatch(
        pattern
      );
    }
  });

  it('reads only the two secrets and the ledger from the environment', () => {
    const used = new Set<string>();
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(
        /\benv\.([A-Z_]+)/gu
      )) {
        used.add(match[1] ?? '');
      }
    }
    expect([...used].sort()).toEqual([
      'MOUNT_ACCEPTANCE_CALLER_KEY',
      'MOUNT_ACCEPTANCE_SIGNING_KEY',
      'SIGNER_LEDGER',
    ]);
  });

  it.each([
    'const r = await fetch(url);',
    'globalThis.fetch(url)',
    'env.OTHER.fetch(request)',
    "import { connect } from 'cloudflare:sockets';",
    'new WebSocket(url)',
    "import { x } from './__tests__/harness';",
    "const m = await import('../__tests__/bundle');",
    'console.log(body)',
    'console.info("k", signature)',
    'const t = process.env.TOKEN;',
  ])('catches %s', (line) => {
    expect(FORBIDDEN.some(([, pattern]) => pattern.test(line))).toBe(true);
  });

  it.each([
    'const entry = { async fetch(): Promise<Response> { return new Response(null); } };',
    "console.warn('[mount-acceptance-signer] refused', correlationId, error);",
  ])('allows %s', (line) => {
    expect(FORBIDDEN.some(([, pattern]) => pattern.test(line))).toBe(false);
  });
});
