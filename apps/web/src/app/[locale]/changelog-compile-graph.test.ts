import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { staticImportModules } from './static-import-modules';

const source = (path: string) =>
  readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');

const changelogPageSource = source(
  'src/app/[locale]/(marketing)/changelog/page.tsx'
);

const changelogEntryPageSource = source(
  'src/app/[locale]/(marketing)/changelog/[slug]/page.tsx'
);

const changelogComponentSources = [
  'src/app/[locale]/(marketing)/changelog/components/app-filter.tsx',
  'src/app/[locale]/(marketing)/changelog/components/changelog-chrome.tsx',
  'src/app/[locale]/(marketing)/changelog/components/changelog-data.ts',
  'src/app/[locale]/(marketing)/changelog/components/changelog-sections.tsx',
  'src/app/[locale]/(marketing)/changelog/components/product-releases-section.tsx',
  'src/app/[locale]/(marketing)/changelog/components/product-releases.ts',
].map(source);

describe('changelog compile graph', () => {
  it('keeps the prerendered changelog page free of Radix-backed UI primitives', () => {
    expect(changelogPageSource).not.toContain('@tuturuuu/ui/badge');
    expect(changelogPageSource).not.toContain('@tuturuuu/ui/button');
  });

  // The entry page was the hole in the rule above: the index was pinned, but
  // /changelog/<slug> still pulled Badge and Card — both client boundaries —
  // into the same public route graph.
  it('keeps the changelog entry page and its parts off the same primitives', () => {
    for (const sourceText of [
      changelogEntryPageSource,
      ...changelogComponentSources,
    ]) {
      expect(sourceText).not.toContain('@tuturuuu/ui/badge');
      expect(sourceText).not.toContain('@tuturuuu/ui/button');
      expect(sourceText).not.toContain('@tuturuuu/ui/card');
      expect(staticImportModules(sourceText)).not.toContain('@tuturuuu/icons');
    }
  });

  // Category colours are looked up in an authored table rather than assembled
  // as `bg-dynamic-${category}`, which Tailwind's scanner cannot see.
  it('keeps changelog category accents out of interpolated class names', () => {
    for (const sourceText of changelogComponentSources) {
      expect(sourceText).not.toMatch(/(?:bg|text|border)-dynamic-\$\{/u);
    }
  });

  // GitHub refuses many requests from shared Worker addresses. The release list
  // ships with the website instead, so a visit never depends on GitHub.
  it('never reads the changelog from GitHub during a visit', () => {
    for (const sourceText of [
      changelogPageSource,
      ...changelogComponentSources,
    ])
      expect(sourceText).not.toMatch(/fetch\(|api\.github\.com/u);
  });
});
