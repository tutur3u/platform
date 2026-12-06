import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { extractWikiLinks } from '../../src/source/wikilinks';
import { convertDocsMarkdown, wikiAnchors } from './convert';

const fixture = readFileSync(
  new URL('./fixtures/mintlify.mdx', import.meta.url),
  'utf8'
);
const body = convertDocsMarkdown(fixture, 'mdx', (href, label, kind) =>
  kind === 'asset'
    ? { href: `https://docs.tuturuuu.com${href}` }
    : { wikilink: `[[platform-docs:platform/setup|${label}]]` }
);

test('maps all Mintlify callouts and preserves their blocks', () => {
  expect(body).toContain('> [!NOTE]\n>\n> An info callout.');
  expect(body).toContain('> [!NOTE]\n>\n> A **note** callout.');
  expect(body).toContain('> [!TIP]\n>\n> A helpful tip.');
  expect(body).toContain(
    '> [!WARNING]\n>\n> A warning.\n>\n> Another paragraph.'
  );
  expect(body).toContain('> [!IMPORTANT]\n>\n> A completed check.');
});

test('maps linked and unlinked cards while preserving descriptions', () => {
  expect(body).toContain('- [[platform-docs:platform/setup|Setup]]');
  expect(body).toContain('  Open the setup guide.');
  expect(body).toContain('- **Reference**');
  expect(body).toContain('  Read the references.');
});

test('maps numbered steps, preserving nested fences', () => {
  expect(body).toContain(
    "1. **Configure**\n\n   ```sh\n   printf '%s' value\n   ```"
  );
  expect(body).toContain('2. **Verify**\n\n   Read the output.');
});

test('maps prose and code tabs to ordered sections with heading IDs', () => {
  expect(body).toContain('### Terminal\n\nStart in a terminal.');
  expect(body).toContain('### Editor\n\nOpen the editor.');
  expect([...wikiAnchors(body)]).toEqual([
    'wiki-heading-terminal',
    'wiki-heading-editor',
  ]);
  expect([...wikiAnchors('## Same\n\n## Same\n')]).toEqual([
    'wiki-heading-same',
    'wiki-heading-same-1',
  ]);
});

test('maps labeled code groups without changing fence language or indentation', () => {
  expect(body).toContain('**First option**\n\n```bash\n  echo first\n```');
  expect(body).toContain('**Second option**\n\n```fish\necho second\n```');
});

test('resolves references, turns images into links, and omits source tags', () => {
  expect(extractWikiLinks(body).map(({ label }) => label)).toEqual([
    'Setup',
    'Overview',
  ]);
  expect(body).toContain(
    '[Screenshot](https://docs.tuturuuu.com/images/setup.png)'
  );
  expect(body).not.toContain('audience:');
  expect(body).not.toContain('[ref]:');
});

test('maps single-line callout paragraphs without dropping meaning', () => {
  const single = convertDocsMarkdown(
    '<Warning>This page is under construction.</Warning>\n\n<Info>See **details**.</Info>\n',
    'mdx',
    () => null
  );
  expect(single).toContain(
    '> [!WARNING]\n>\n> This page is under construction.'
  );
  expect(single).toContain('> [!NOTE]\n>\n> See **details**.');
});

test('holds executable expressions and unreviewed components', () => {
  const resolve = () => null;
  expect(() =>
    convertDocsMarkdown('<Card title={value} />', 'mdx', resolve)
  ).toThrow('Unsupported component attribute');
  expect(() => convertDocsMarkdown('{value}', 'mdx', resolve)).toThrow(
    'Executable MDX'
  );
  expect(() => convertDocsMarkdown('<Unknown />', 'mdx', resolve)).toThrow(
    'Unsupported MDX component'
  );
  expect(() =>
    convertDocsMarkdown('Inline <Warning>text</Warning> fails.', 'mdx', resolve)
  ).toThrow('Unsupported inline MDX component');
});
