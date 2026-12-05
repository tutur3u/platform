import { parse } from '@babel/parser';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const source = fileURLToPath(new URL('../src', import.meta.url));

function imports(file: string): string[] {
  const tree = parse(readFileSync(`${source}/${file}`, 'utf8'), {
    sourceType: 'module',
    plugins: ['typescript'],
    createImportExpressions: true,
  });
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== 'object') return;
    const node = value as {
      type?: string;
      source?: { value?: unknown };
      callee?: { name?: string };
    };
    if (
      node.type === 'ImportExpression' ||
      (node.type === 'CallExpression' && node.callee?.name === 'require')
    )
      found.push('<dynamic module>');
    if (
      [
        'ImportDeclaration',
        'ExportNamedDeclaration',
        'ExportAllDeclaration',
      ].includes(node.type ?? '') &&
      typeof node.source?.value === 'string'
    )
      found.push(node.source.value);
    for (const child of Object.values(node)) visit(child);
  };
  visit(tree.program);
  return found;
}

const files = readdirSync(source, { recursive: true, encoding: 'utf8' }).filter(
  (file) => file.endsWith('.ts')
);

test('portable source imports only research-core and its own modules', () => {
  const portable = files.filter((file) => !file.startsWith('node/'));
  expect(portable.length).toBeGreaterThan(10);
  for (const file of portable)
    for (const dependency of imports(file))
      expect(dependency, file).toMatch(/^(?:\.\/|@tuturuuu\/research-core$)/);
});

test('the node entry reads package files only: no process, network or framework modules', () => {
  for (const file of files.filter((file) => file.startsWith('node/')))
    for (const dependency of imports(file))
      expect(dependency, file).toMatch(/^(?:\.\.?\/|node:fs\/promises$)/);
});

test('no source can start a process, open a socket or reach Cloudflare runtime APIs', () => {
  for (const file of files) {
    const text = readFileSync(`${source}/${file}`, 'utf8');
    expect(text, file).not.toMatch(
      /child_process|node:net|node:http|Bun\.spawn|cloudflare:|from 'next|from 'react/
    );
  }
});
