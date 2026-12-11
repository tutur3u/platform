import { expect, test } from 'vitest';
import type { DocsPage, Inventory } from './inventory';
import { generateSeed } from './seed';

function page(
  route: string,
  source: string,
  options: Partial<DocsPage> = {}
): DocsPage {
  return {
    sourcePath: `${route}.mdx`,
    route,
    path: route,
    source,
    hash: '',
    position: 1,
    title: route,
    space: 'platform-docs',
    ...options,
  };
}

function inventory(...pages: DocsPage[]): Inventory {
  return {
    pages: new Map(pages.map((page) => [page.route, page])),
    redirects: new Map([['old-guide', 'platform/guide']]),
    classificationBase: '',
    classificationSha256: '',
    publicAudience: 'draft',
    absent: [],
    asset: (route) =>
      route === 'images/diagram.png' ? { bytes: 5, sha256: 'hash' } : undefined,
  };
}

test('resolves aliases, locale prefixes, fragments and cross-space links for restricted readers', () => {
  const guide = page('platform/guide', '## Hello world\n\n## Hello world');
  const developer = page(
    'build/setup',
    '[Alias](/old-guide#hello-world)\n\n[Locale](https://docs.tuturuuu.com/vi/platform/guide.mdx#hello-world-1)\n\n![Diagram](/images/diagram.png)',
    { space: 'developer-docs' }
  );
  const seed = generateSeed(inventory(guide, developer), false);
  const setup = seed.files.find(({ path }) => path === developer.path);
  expect(seed.blocked.size).toBe(0);
  expect(setup?.content).toContain(
    '[[platform-docs:platform/guide#hello-world|Alias]]'
  );
  expect(setup?.content).toContain(
    '[[platform-docs:platform/guide#hello-world-1|Locale]]'
  );
  expect(setup?.content).toContain(
    '[Diagram](https://docs.tuturuuu.com/images/diagram.png)'
  );
  expect(seed.assets.get(developer.route)).toEqual([
    {
      href: 'https://docs.tuturuuu.com/images/diagram.png',
      alt: 'Diagram',
      extension: '.png',
      bytes: 5,
      sha256: 'hash',
    },
  ]);
});

test('holds a page when its destination becomes blocked, then holds inbound links transitively', () => {
  const target = page('platform/guide', '## Hello');
  const middle = page('platform/related', '[Unknown heading](guide#missing)');
  const inbound = page('platform/inbound', '[Related](related)');
  const seed = generateSeed(inventory(target, middle, inbound), false);
  expect([...seed.blocked]).toEqual([
    [
      'platform/related',
      ['Unresolved heading in docs destination: platform/guide.mdx'],
    ],
    [
      'platform/inbound',
      ['Unavailable docs destination: platform/related.mdx'],
    ],
  ]);
});

test('only the explicit fallback allows labels for known unavailable pages', () => {
  const missing = page('platform/guide', '## Hello', {
    space: undefined,
    reason: 'Outside pilot scope',
  });
  const source = page('platform/source', '[Read the guide](guide)');
  const docs = inventory(missing, source);
  expect(generateSeed(docs, false).blocked.has(source.route)).toBe(true);
  const seed = generateSeed(docs, true);
  expect(seed.degraded.get(source.route)).toEqual([
    'Unavailable docs destination: platform/guide.mdx',
  ]);
  const body = seed.files.find(({ path }) => path === source.path)?.content;
  expect(body).toContain('Read the guide');
  expect(body).not.toContain('[Read the guide]');
});

test('held, restricted and unknown routes block even with the fallback enabled', () => {
  const held = page('build/devops/runbook', '## Held', {
    space: undefined,
    reason: 'Held by classification',
  });
  const restricted = page('build/setup', '## Setup', {
    space: 'developer-docs',
  });
  const source = page(
    'platform/source',
    '[Held](/build/devops/runbook)\n\n[Restricted](/build/setup)\n\n[Unknown](/unknown)'
  );
  const seed = generateSeed(inventory(held, restricted, source), true);
  expect(seed.blocked.get(source.route)).toEqual([
    'Held docs destination: build/devops/runbook.mdx',
    'Restricted docs destination: build/setup.mdx',
    'Unresolved docs route: /unknown',
  ]);
});

test('holds links the Wiki renderer would discard', () => {
  const source = page(
    'platform/source',
    '[Product](https://tuturuuu.com/product)'
  );
  const seed = generateSeed(inventory(source), false);
  expect(seed.blocked.get(source.route)).toEqual([
    'Unsupported rendered link URL',
  ]);
});

test('holds converted Markdown that cannot fit in one Wiki page', () => {
  const huge = page(
    'platform/large',
    `\`\`\`txt\n${'é'.repeat(500_000)}\n\`\`\`\n`
  );
  const ordinary = page('platform/guide', '## Quick start');
  const seed = generateSeed(inventory(huge, ordinary), false);

  expect(seed.blocked.get(huge.route)).toEqual([
    'Invalid Markdown, destination or Wiki payload',
  ]);
  expect(
    seed.files.flatMap(({ sourcePath }) => (sourcePath ? [sourcePath] : []))
  ).toEqual([ordinary.sourcePath]);
});
