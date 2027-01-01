import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const root = new URL('../../', import.meta.url);
const local = (path) => readFileSync(new URL(path, root), 'utf8');

export function signingInputs(
  workflow,
  read = local,
  list = (dir) => readdirSync(new URL(dir + '/', root), { recursive: true })
) {
  const sign = /^  sign:\n([\s\S]*?)(?=^  \w[^\n]*:\s*$|(?![\s\S]))/mu.exec(
    workflow
  )?.[1];
  if (!sign) throw new Error('Missing signing job');
  const roots = [
    ...sign.matchAll(/(?:bash|node) (scripts\/[\w./-]+\.(?:mjs|sh))/gu),
  ].map(([, path]) => path);
  if (!roots.length) throw new Error('No signing commands');
  const directories = [
    ...sign.matchAll(
      /^\s+(apps\/desktop\/app\/(?:packaging|src\/main\/engine))$/gmu
    ),
  ].map(([, path]) => path);
  const assets = [];
  for (const directory of directories)
    for (const path of list(directory))
      if (/\.(?:plist|json|mjs|ts|sh)$/u.test(path) && !/\.test\./u.test(path))
        assets.push(posix.join(directory, path));

  const visited = new Set();
  function visit(path) {
    if (visited.has(path)) return;
    if (path.startsWith('../') || path.startsWith('/'))
      throw new Error('Signing input outside the repository');
    visited.add(path);
    const contents = read(path).replace(/^import type .*$/gmu, '');
    const refs = contents.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew URL\(\s*|\bjoin\(\s*import\.meta\.dirname\s*,\s*)['"]([^'"]+)['"]/gu
    );
    for (const [, ref] of refs)
      if (
        (ref.startsWith('.') && posix.extname(ref)) ||
        /^(?:[^/]+\.(?:sh|py))$/u.test(ref)
      )
        visit(posix.join(posix.dirname(path), ref));
  }
  roots.forEach(visit);
  for (const asset of assets) {
    read(asset);
    visited.add(asset);
  }
  return [...visited].sort();
}
