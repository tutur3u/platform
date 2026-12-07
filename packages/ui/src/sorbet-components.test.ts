import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = existsSync(resolve(process.cwd(), 'packages/ui/package.json'))
  ? process.cwd()
  : resolve(process.cwd(), '../..');

function readUiFile(name: string) {
  return readFileSync(resolve(repoRoot, 'packages/ui/src', name), 'utf8');
}

const css = readUiFile('sorbet-components.css').replace(
  /\/\*[\s\S]*?\*\//g,
  ''
);

/** Selector lists of every style rule, including those nested in @media. */
function ruleSelectors(source: string): string[] {
  const selectors: string[] = [];
  for (const match of source.matchAll(/([^{};]+)\{/g)) {
    const selector = match[1]!.trim();
    if (selector.startsWith('@')) continue;
    selectors.push(selector.replace(/\s+/g, ' '));
  }
  return selectors;
}

describe('Sorbet components', () => {
  it('scopes every rule to the Sorbet design, leaving classic unchanged', () => {
    const selectors = ruleSelectors(css);
    expect(selectors.length).toBeGreaterThan(5);
    for (const selector of selectors) {
      expect(selector, selector).toMatch(/^:root\[data-ui="sorbet"\]/);
      expect(selector, selector).not.toMatch(/,(?!\s*(?:\[|\.|:not|\)))/);
    }
  });
  it('reads only shared tokens, never raw colours', () => {
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
  });
});
