// The sample-data app has no code that could reach a server.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(__dirname, '..');
const IMPORT =
  /(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"](\.[^'"]+)['"]|(?:require|import)\(\s*['"](\.[^'"]+)['"]\s*\)/g;

function resolveModule(from: string, path: string): string | null {
  const base = resolve(dirname(from), path);
  const files = ['.ts', '.tsx', '/index.ts', '/index.tsx'].map(
    (end) => base + end
  );
  return files.find((file) => existsSync(file)) ?? null;
}

function reachable(entry: string): string[] {
  const seen = new Set<string>();
  const open = [join(root, entry)];
  for (let file = open.pop(); file; file = open.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, from, call] of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const next = resolveModule(file, (from ?? call) as string);
      if (next) open.push(next);
    }
  }
  return [...seen].map((file) => relative(root, file));
}

const network =
  /^src\/(?:auth|config|connected|data|state)\/|^src\/services\.ts$/;

test('nothing it imports talks to a server', () => {
  const files = reachable('index.preview.tsx');
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => network.test(file))).toEqual([]);
  // The same walk does find it in the connected app.
  expect(reachable('index.tsx')).toContain('src/data/task-api.ts');
});
