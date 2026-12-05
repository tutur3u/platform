import { parse } from '@babel/parser';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

interface AstNode {
  type: string;
  [key: string]: unknown;
}

function astNode(value: unknown): value is AstNode {
  return (
    value !== null &&
    typeof value === 'object' &&
    'type' in value &&
    typeof value.type === 'string'
  );
}

function dependencies(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(dependencies);
  if (!astNode(value)) return [];
  if (
    value.type === 'ImportExpression' ||
    value.type === 'TSImportEqualsDeclaration' ||
    value.type === 'TSImportType' ||
    (value.type === 'CallExpression' &&
      astNode(value.callee) &&
      ['import', 'require'].includes(String(value.callee.name)))
  ) {
    return ['<dynamic module>'];
  }
  if (
    [
      'ImportDeclaration',
      'ExportNamedDeclaration',
      'ExportAllDeclaration',
    ].includes(value.type) &&
    astNode(value.source) &&
    typeof value.source.value === 'string'
  ) {
    return [value.source.value];
  }
  return Object.values(value).flatMap(dependencies);
}

test('portable source depends only on relative modules inside research-core/src', () => {
  const source = fileURLToPath(new URL('../src', import.meta.url));
  const files = readdirSync(source, {
    recursive: true,
    encoding: 'utf8',
  }).filter((file) => file.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(0);
  for (const file of files) {
    const path = resolve(source, file);
    const tree = parse(readFileSync(path, 'utf8'), {
      sourceType: 'module',
      plugins: ['typescript'],
      createImportExpressions: true,
    });
    for (const dependency of dependencies(tree)) {
      expect(dependency, file).toMatch(/^\.\.?\//);
      expect(resolve(dirname(path), dependency), file).toMatch(
        `${source}${sep}`
      );
    }
  }
});
