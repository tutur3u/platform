import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { parseWikiMarkdownFile } from '../../src/source/files';
import { readInventory, sha256 } from './inventory';
import { manifestPages } from './manifest-pages';
import { readPublicApproval } from './public-approval';
import { generateSeed } from './seed';

const approvedStrict = 'platform/features/account-benefits.mdx';
const approvedSoft = 'learn/examples/overview.mdx';
const unapprovedA = 'platform/components/workspace-wrapper.mdx';
const droppedGuards = 'platform/features/usage-accounting-guards.mdx';
const droppedNotif = 'platform/features/notification-access.mdx';
const secB = 'build/setup.mdx';
const config = 'apps/docs/docs.json';
const allowlist = 'scripts/docs-safety-allowlist.json';
const docsPath = (path: string) => `apps/docs/${path}`;

const strictSource =
  '---\ntitle: Account benefits\naudience: users\n---\n\n## Benefits\n\nManage your workspace.\n';
const softSource =
  '---\ntitle: Examples\naudience: public-learn\n---\n\nThe main [WorkspaceWrapper documentation](/platform/components/workspace-wrapper) includes code samples.\n';
const unapprovedASource =
  '---\ntitle: WorkspaceWrapper\naudience: developers\n---\n\n## API\n';
const droppedGuardsSource =
  '---\ntitle: Usage accounting safety guards\naudience: users\n---\n\nINTERNAL_GUARDS_SENTINEL_TEXT\n';
const droppedNotifSource =
  '---\ntitle: Notification access\naudience: users\n---\n\nINTERNAL_NOTIF_SENTINEL_TEXT\n';
const secBSource = '---\ntitle: Setup\naudience: internal\n---\n\n## Setup\n';

let fixture: string;
let repo: string;
let classification: string;
let approvalPath: string;
let baseCommit: string;
let classificationSha: string;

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

function write(path: string, content: string) {
  const file = join(repo, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function writeApproval(overrides: Record<string, unknown> = {}) {
  const doc = {
    version: 1,
    status: 'APPROVED',
    ack: 'ACK-CLASSIFY Iris 07 Dec 00:20',
    sourceCommit: baseCommit,
    classificationBase: baseCommit,
    classificationSha256: classificationSha,
    cohortSha256: 'a'.repeat(64),
    droppedByAck: [droppedGuards, droppedNotif],
    pages: [
      {
        path: approvedStrict,
        sourceSha256: sha256(strictSource),
        allowUnimportedLinkText: false,
      },
      {
        path: approvedSoft,
        sourceSha256: sha256(softSource),
        allowUnimportedLinkText: true,
      },
    ],
    ...overrides,
  };
  writeFileSync(approvalPath, JSON.stringify(doc, null, 2));
}

beforeEach(() => {
  fixture = mkdtempSync(join(tmpdir(), 'docs-wiki-public-'));
  repo = join(fixture, 'source');
  classification = join(fixture, 'classification.md');
  approvalPath = join(fixture, 'approval.json');
  mkdirSync(repo);
  git('init', '-q', '--object-format=sha1');
  write(
    config,
    JSON.stringify({
      navigation: {
        pages: [
          'platform/features/account-benefits',
          'learn/examples/overview',
        ],
      },
    })
  );
  write(allowlist, '{"entries":[]}');
  write(docsPath(approvedStrict), strictSource);
  write(docsPath(approvedSoft), softSource);
  write(docsPath(unapprovedA), unapprovedASource);
  write(docsPath(droppedGuards), droppedGuardsSource);
  write(docsPath(droppedNotif), droppedNotifSource);
  write(docsPath(secB), secBSource);
  git('add', '--', '.');
  git('commit', '-qm', 'Stage public docs fixture');
  baseCommit = git('rev-parse', 'HEAD');

  const classText = [
    `Base: \`origin/main\` ${baseCommit}.`,
    'Inventory: 6 MDX pages',
    '## A. Product',
    `| \`${approvedStrict}\` | users | public | Product |`,
    `| \`${approvedSoft}\` | public-learn | public | Examples |`,
    `| \`${unapprovedA}\` | developers | public | Component |`,
    `| \`${droppedGuards}\` | users | public | Guards |`,
    `| \`${droppedNotif}\` | users | public | Notifications |`,
    '## B. Developer',
    `| \`${secB}\` | internal | internal | Setup |`,
  ].join('\n');
  writeFileSync(classification, classText);
  classificationSha = sha256(classText);
});

afterEach(() => {
  rmSync(fixture, { recursive: true, force: true });
});

test('stages only approved pages into public-docs with audience: public and drops excluded pages cleanly', () => {
  writeApproval();
  const approval = readPublicApproval(approvalPath);
  const inventory = readInventory(repo, baseCommit, classification, {
    mode: 'public',
    approval,
  });
  const seed = generateSeed(inventory, false);

  expect(seed.blocked.size).toBe(0);
  const sourceFiles = seed.files.filter((file) => file.sourcePath);
  expect(sourceFiles.map((file) => file.sourcePath).sort()).toEqual([
    approvedSoft,
    approvedStrict,
  ]);
  for (const file of seed.files) {
    expect(file.space).toBe('public-docs');
    expect(parseWikiMarkdownFile(file.content).frontmatter.audience).toBe(
      'public'
    );
    expect(file.content).not.toContain('INTERNAL_GUARDS_SENTINEL_TEXT');
    expect(file.content).not.toContain('INTERNAL_NOTIF_SENTINEL_TEXT');
  }
  const softOut = sourceFiles.find((file) => file.sourcePath === approvedSoft);
  expect(softOut?.content).toContain(
    'The main WorkspaceWrapper documentation includes code samples.'
  );
  expect(softOut?.content).not.toContain(
    '/platform/components/workspace-wrapper'
  );
});

test('rejects UNAPPROVED files unless allowUnapprovedStaging is explicitly set', () => {
  writeApproval({ status: 'UNAPPROVED', ack: 'UNAPPROVED PLACEHOLDER' });
  expect(() => readPublicApproval(approvalPath)).toThrow(
    'Public approval file is not APPROVED'
  );
  const dry = readPublicApproval(approvalPath, {
    allowUnapprovedStaging: true,
  });
  expect(dry.status).toBe('UNAPPROVED');
});

test('rejects digest drift, held/Section B entries, and overlapping dropped paths', () => {
  writeApproval({
    pages: [
      {
        path: approvedStrict,
        sourceSha256: '0'.repeat(64),
        allowUnimportedLinkText: false,
      },
    ],
  });
  const badDigest = readPublicApproval(approvalPath);
  expect(() =>
    readInventory(repo, baseCommit, classification, {
      mode: 'public',
      approval: badDigest,
    })
  ).toThrow(
    `Approved public page digest mismatch at pinned source: ${approvedStrict}`
  );

  writeApproval({
    pages: [
      {
        path: secB,
        sourceSha256: sha256(secBSource),
        allowUnimportedLinkText: false,
      },
    ],
  });
  const badSection = readPublicApproval(approvalPath);
  expect(() =>
    readInventory(repo, baseCommit, classification, {
      mode: 'public',
      approval: badSection,
    })
  ).toThrow(`Approved public page is not an eligible Section A entry: ${secB}`);

  writeApproval({
    pages: [
      {
        path: droppedGuards,
        sourceSha256: sha256(droppedGuardsSource),
        allowUnimportedLinkText: false,
      },
    ],
  });
  expect(() => readPublicApproval(approvalPath)).toThrow(
    `Approved public page is also listed as dropped: ${droppedGuards}`
  );
});

test('hard-blocks links from public-docs to Section B/build even when allowUnimportedLinkText is true', () => {
  const linkToB = 'platform/features/leak.mdx';
  const leakSource =
    '---\ntitle: Leak\naudience: users\n---\n\nSee [Setup](/build/setup).\n';
  write(docsPath(linkToB), leakSource);
  git('add', '--', docsPath(linkToB));
  git('commit', '-qm', 'Add leak fixture');
  const nextCommit = git('rev-parse', 'HEAD');
  const classText = [
    `Base: \`origin/main\` ${nextCommit}.`,
    'Inventory: 2 MDX pages',
    '## A. Product',
    `| \`${linkToB}\` | users | public | Leak |`,
    '## B. Developer',
    `| \`${secB}\` | internal | internal | Setup |`,
  ].join('\n');
  writeFileSync(classification, classText);
  const nextClassSha = sha256(classText);

  writeFileSync(
    approvalPath,
    JSON.stringify({
      version: 1,
      status: 'APPROVED',
      ack: 'ACK-CLASSIFY Iris 07 Dec 00:20',
      sourceCommit: nextCommit,
      classificationSha256: nextClassSha,
      cohortSha256: 'b'.repeat(64),
      droppedByAck: [],
      pages: [
        {
          path: linkToB,
          sourceSha256: sha256(leakSource),
          allowUnimportedLinkText: true,
        },
      ],
    })
  );
  const approval = readPublicApproval(approvalPath);
  const inventory = readInventory(repo, nextCommit, classification, {
    mode: 'public',
    approval,
  });
  const seed = generateSeed(inventory, true);
  expect(seed.blocked.get('platform/features/leak')).toEqual([
    `Held docs destination: ${secB}`,
  ]);
});

test('verifies cohortSha256 against the cohort file when cohortFile is named', () => {
  const cohort = `${approvedStrict}\n${approvedSoft}\n`;
  const cohortPath = join(fixture, 'cohort.txt');
  writeFileSync(cohortPath, cohort);
  writeApproval({ cohortFile: 'cohort.txt', cohortSha256: sha256(cohort) });
  expect(readPublicApproval(approvalPath).cohortSha256).toBe(sha256(cohort));

  writeFileSync(cohortPath, `${cohort}${unapprovedA}\n`);
  expect(() => readPublicApproval(approvalPath)).toThrow(
    'Public approval cohortSha256 does not match cohortFile'
  );

  rmSync(cohortPath);
  expect(() => readPublicApproval(approvalPath)).toThrow(
    'Public approval cohortFile cannot be read'
  );
});

test('stamps every UNAPPROVED staging file as audience: draft', () => {
  writeApproval({ status: 'UNAPPROVED', ack: 'UNAPPROVED PLACEHOLDER' });
  const approval = readPublicApproval(approvalPath, {
    allowUnapprovedStaging: true,
  });
  const seed = generateSeed(
    readInventory(repo, baseCommit, classification, {
      mode: 'public',
      approval,
    }),
    false
  );

  expect(seed.blocked.size).toBe(0);
  expect(seed.files.some((file) => !file.sourcePath)).toBe(true);
  expect(
    new Set(
      seed.files.map(
        (file) => parseWikiMarkdownFile(file.content).frontmatter.audience
      )
    )
  ).toEqual(new Set(['draft']));
});

test('rejects an approved page that is absent from the source commit', () => {
  const ghost = 'platform/features/ghost.mdx';
  writeApproval({
    pages: [
      {
        path: ghost,
        sourceSha256: '0'.repeat(64),
        allowUnimportedLinkText: false,
      },
    ],
  });
  const approval = readPublicApproval(approvalPath);
  expect(() =>
    readInventory(repo, baseCommit, classification, {
      mode: 'public',
      approval,
    })
  ).toThrow(`Approved public page is absent from source commit: ${ghost}`);
});

test('rejects an approved page that differs from the classification base', () => {
  const edited = `${strictSource}\nEdited after classification.\n`;
  write(docsPath(approvedStrict), edited);
  git('add', '--', docsPath(approvedStrict));
  git('commit', '-qm', 'Edit an approved page');
  const nextCommit = git('rev-parse', 'HEAD');
  // The digest matches the new source, so only the base comparison can refuse.
  writeApproval({
    sourceCommit: nextCommit,
    pages: [
      {
        path: approvedStrict,
        sourceSha256: sha256(edited),
        allowUnimportedLinkText: false,
      },
    ],
  });
  const approval = readPublicApproval(approvalPath);
  expect(() =>
    readInventory(repo, nextCommit, classification, {
      mode: 'public',
      approval,
    })
  ).toThrow(
    `Approved public page differs from classification base: ${approvedStrict}`
  );
});

test('records the emitted audience and presort matches of each manifest page', () => {
  writeApproval();
  const inventory = readInventory(repo, baseCommit, classification, {
    mode: 'public',
    approval: readPublicApproval(approvalPath),
  });
  const seed = generateSeed(inventory, false);
  const pages = new Map(
    manifestPages(inventory, seed, seed.files, 'public').map((entry) => [
      entry.sourcePath,
      entry,
    ])
  );

  expect(pages.get(approvedStrict)).toMatchObject({
    emittedAudience: 'public',
    presortMatches: [],
    status: 'importable',
  });
  expect(pages.get(droppedGuards)).toMatchObject({
    presortMatches: ['security-controls'],
    status: 'skipped',
  });
  expect(JSON.stringify([...pages.values()])).not.toContain(
    'INTERNAL_GUARDS_SENTINEL_TEXT'
  );
});
