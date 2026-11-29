import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseWikiMarkdownFile } from '../../src/source/files';
import { readInventory } from './inventory';
import { generateSeed } from './seed';

const guide = 'platform/guides/intro.mdx';
const setup = 'build/setup.mdx';
const diagram = 'images/diagram.png';
const config = 'apps/docs/docs.json';
const allowlist = 'scripts/docs-safety-allowlist.json';
const docsPath = (path: string) => `apps/docs/${path}`;
const guideSource =
  '---\ntitle: Getting started\naudience: users\n---\n\n## Start here\n';
let fixture: string;
let repo: string;
let classification: string;

function git(...args: string[]) {
  return execFileSync(
    'git',
    [
      '-C',
      repo,
      '-c',
      'user.name=Wiki fixture',
      '-c',
      'user.email=wiki-fixture@example.test',
      '-c',
      'core.hooksPath=/dev/null',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();
}

function write(path: string, content: string | Uint8Array) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function commit(paths: string[]) {
  git('add', '--', ...paths);
  git('commit', '-qm', 'Stage docs fixture');
  return git('rev-parse', 'HEAD');
}

function classify(base: string) {
  writeFileSync(
    classification,
    [
      `Base: \`origin/main\` ${base}.`,
      'Inventory: 2 MDX pages',
      '## A. Product',
      `| \`${guide}\` | Intro | public | Product guide |`,
      '## B. Developer',
      `| \`${setup}\` | Setup | internal | Developer guide |`,
    ].join('\n')
  );
}

function classifiedCommit() {
  const base = commit([
    config,
    allowlist,
    docsPath(guide),
    docsPath(setup),
    docsPath(diagram),
  ]);
  classify(base);
  return base;
}

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'docs-wiki-inventory-'));
  repo = join(fixture, 'source');
  classification = join(fixture, 'classification.md');
  mkdirSync(repo);
  git('init', '-q', '--object-format=sha1');
  write(
    config,
    JSON.stringify({
      navigation: { pages: ['build/setup', 'platform/guides/intro'] },
    })
  );
  write(allowlist, '{"entries":[]}');
  write(docsPath(guide), guideSource);
  write(docsPath(setup), '## Developer setup\n');
  write(docsPath(diagram), Uint8Array.of(0xc3, 0xa9, 30, 40));
});

afterEach(() => {
  rmSync(fixture, { recursive: true, force: true });
});

test('stages pinned Markdown and navigation deterministically after the checkout advances', () => {
  const base = classifiedCommit();
  write(docsPath(guide), guideSource.replace('Start here', 'Checkout edit'));
  write(
    config,
    JSON.stringify({ navigation: { pages: ['platform/guides/intro'] } })
  );
  commit([docsPath(guide), config]);

  const stage = () =>
    generateSeed(readInventory(repo, base, classification), false);
  const seed = stage();
  expect(seed.blocked.size).toBe(0);
  expect(seed.files).toEqual(stage().files);

  const platformPages = seed.files
    .filter(({ space }) => space === 'platform-docs')
    .map(({ content }) => parseWikiMarkdownFile(content));
  expect(platformPages).toMatchObject([
    {
      path: 'platform/guides/intro',
      title: 'Getting started',
      position: 1,
      body: '## Start here\n',
    },
    { path: 'platform/guides', position: 1, body: '' },
    { path: 'platform', position: 1, body: '' },
  ]);
});

test('holds changed and unclassified sources while staging unaffected classified pages', () => {
  classifiedCommit();
  const newPage = 'platform/extra.mdx';
  write(
    docsPath(guide),
    guideSource.replace('Start here', 'Unreviewed change')
  );
  write(docsPath(newPage), guideSource);
  const source = commit([docsPath(guide), docsPath(newPage)]);

  const inventory = readInventory(repo, source, classification);
  expect(inventory.pages.get('platform/guides/intro')?.reason).toBe(
    'Source differs from classification base'
  );
  expect(inventory.pages.get('platform/extra')?.reason).toBe(
    'Missing classification'
  );
  const seed = generateSeed(inventory, false);
  expect(
    seed.files.flatMap(({ sourcePath }) => (sourcePath ? [sourcePath] : []))
  ).toEqual([setup]);
});

test('refuses ambiguous routes shared by Markdown and MDX source files', () => {
  classifiedCommit();
  const other = docsPath('platform/guides/intro.md');
  write(other, '# A second intro\n');
  const source = commit([other]);

  expect(() => readInventory(repo, source, classification)).toThrow(
    'Duplicate docs route: platform/guides/intro'
  );
});

test('takes asset size and digest from the pinned tree and ignores untracked assets', () => {
  const base = classifiedCommit();
  write(docsPath(diagram), 'Worktree edit');
  write(docsPath('images/draft.png'), 'Untracked asset');

  const inventory = readInventory(repo, base, classification);
  expect(inventory.asset(diagram)).toEqual({
    bytes: 4,
    sha256: '35a84b5706e6e31eb7753bf6cc92b11e18b3589ed5004ba9a4c077c1e04d4993',
  });
  expect(inventory.asset('images/draft.png')).toBeUndefined();
});

test('requires classification ancestry even when the snapshots match', () => {
  const base = classifiedCommit();
  git('commit', '--allow-empty', '-qm', 'Advance docs fixture');
  const descendant = git('rev-parse', 'HEAD');
  expect(() => readInventory(repo, descendant, classification)).not.toThrow();

  const tree = git('rev-parse', 'HEAD^{tree}');
  const unrelated = git('commit-tree', tree, '-m', 'Independent docs fixture');

  expect(() => readInventory(repo, unrelated, classification)).toThrow(
    `merge-base --is-ancestor ${base} ${unrelated}`
  );
});
