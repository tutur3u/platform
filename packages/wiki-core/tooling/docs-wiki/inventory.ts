import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path/posix';
import {
  docsSafetyErrors,
  navigationPages,
} from '../../../../scripts/docs-audit.js';
import { splitWikiFrontmatter } from '../../src/source/files';
import { wikiSourcePathSchema } from '../../src/source/schemas';
import { normalizeWikiPath } from '../../src/source/wikilinks';
import type { PublicApproval } from './public-approval';

export const spaces = {
  'platform-docs': 'workspace',
  'developer-docs': 'restricted',
  'public-docs': 'public',
} as const;

export type Space = keyof typeof spaces;
export type ConverterMode = 'internal' | 'public';
type Classification = 'A' | 'B' | 'C';

export type DocsPage = {
  sourcePath: string;
  route: string;
  path: string;
  position: number;
  hash: string;
  classification?: Classification;
  audience?: string;
  allowUnimportedLinkText?: boolean;
  space?: Space;
  source: string;
  title: string;
  reason?: string;
};

type GitFile = { mode: string; oid: string; bytes: number };
type DocsConfig = {
  navigation: unknown;
  redirects?: { source: string; destination: string }[];
};

const prefix = 'apps/docs/';
const allowlistPath = 'scripts/docs-safety-allowlist.json';

export function sha256(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest('hex');
}

export interface ReadInventoryOptions {
  mode?: ConverterMode;
  approval?: PublicApproval;
  requireSourceAudiencePublic?: boolean;
}

export function readInventory(
  root: string,
  sourceCommit: string,
  classificationFile: string,
  options: ReadInventoryOptions = {}
) {
  const mode = options.mode ?? 'internal';
  const approval = options.approval;
  if (mode === 'public' && !approval) {
    throw new Error('Public mode requires an --approved file');
  }
  if (mode === 'internal' && approval) {
    throw new Error('Internal mode does not accept an --approved file');
  }
  function git(...args: string[]) {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      maxBuffer: 24 * 1024 * 1024,
    });
  }
  if (
    !/^[a-f0-9]{40}$/.test(sourceCommit) ||
    git('rev-parse', '--verify', `${sourceCommit}^{commit}`).trim() !==
      sourceCommit
  )
    throw new Error('Supply the full pinned docs commit SHA');

  const classificationText = readFileSync(classificationFile, 'utf8');
  const classificationRef = /\bBase: `origin\/main` ([a-f0-9]{10,40})\./.exec(
    classificationText
  )?.[1];
  if (!classificationRef) throw new Error('Missing classification base');
  const classificationBase = git(
    'rev-parse',
    '--verify',
    `${classificationRef}^{commit}`
  ).trim();
  git('merge-base', '--is-ancestor', classificationBase, sourceCommit);
  const classification = new Map<
    string,
    { section: Classification; held: boolean }
  >();
  let section: Classification | undefined;
  for (const line of classificationText.split(/\r?\n/)) {
    if (line.startsWith('## ')) {
      section = /^## ([ABC])\./.exec(line)?.[1] as Classification | undefined;
    }
    const row =
      /^\| `([\w./-]+\.mdx?)` \| ([^|]+) \| (public|internal) \| ([^|]+) \|/.exec(
        line
      );
    if (!row) continue;
    const [, path, , proposed, reason] = row;
    if (
      !section ||
      !path ||
      classification.has(path) ||
      (section === 'A') !== (proposed === 'public')
    )
      throw new Error('Invalid or duplicate classification row');
    classification.set(path, {
      section,
      held: /held\b|keep off the wiki/i.test(reason ?? ''),
    });
  }
  const expectedCount = /\bInventory: (\d+) MDX pages\b/.exec(
    classificationText
  )?.[1];
  if (!expectedCount || classification.size !== Number(expectedCount))
    throw new Error('Classification row count differs from inventory header');

  const files = new Map<string, GitFile>();
  for (const entry of git(
    'ls-tree',
    '-r',
    '-l',
    '-z',
    sourceCommit,
    '--',
    prefix,
    allowlistPath
  ).split('\0')) {
    if (!entry) continue;
    const match = /^(\d+) blob ([a-f0-9]{40}) +(\d+)\t(.+)$/s.exec(entry);
    if (!match) throw new Error('Unsupported source tree entry');
    const [, mode, oid, size, path] = match;
    if (!mode || !oid || !size || !path)
      throw new Error('Unrecognized source tree entry');
    files.set(path, { mode, oid, bytes: Number(size) });
  }
  function contents(path: string) {
    const file = files.get(path);
    if (!file || file.mode === '120000')
      throw new Error(`Expected a tracked regular file: ${path}`);
    return git('cat-file', 'blob', file.oid);
  }

  const config = JSON.parse(contents(`${prefix}docs.json`)) as DocsConfig;
  const navigation = new Map(
    navigationPages(config.navigation).map((route, position) => [
      route,
      position,
    ])
  );
  const redirects = new Map<string, string>();
  for (const redirect of config.redirects ?? []) {
    if (
      !/^\/[\w/-]+$/.test(redirect.source) ||
      !/^\/[\w/-]+$/.test(redirect.destination)
    )
      throw new Error('Unsupported docs redirect');
    const source = redirect.source.slice(1);
    if (redirects.has(source)) throw new Error('Duplicate docs redirect');
    redirects.set(source, redirect.destination.slice(1));
  }

  const entries = JSON.parse(contents(allowlistPath)).entries as {
    path?: string;
    rule?: string;
    reason?: string;
  }[];
  const allowed = new Set(
    entries.map(({ path, rule, reason }) => {
      if (!path || !rule || !reason?.trim())
        throw new Error('Invalid docs safety allowlist entry');
      return `${path}|${rule}`;
    })
  );

  const changes = new Set(
    git(
      'diff',
      '--no-renames',
      '--name-only',
      '-z',
      classificationBase,
      sourceCommit,
      '--',
      prefix
    ).split('\0')
  );
  const classificationSha256 = sha256(classificationText);
  if (approval) {
    if (approval.sourceCommit !== sourceCommit) {
      throw new Error(
        `Public approval sourceCommit (${approval.sourceCommit}) does not match pinned --source (${sourceCommit})`
      );
    }
    if (approval.classificationSha256 !== classificationSha256) {
      throw new Error(
        'Public approval classificationSha256 does not match the classification file'
      );
    }
  }
  const matchedApproved = new Set<string>();
  const pages = new Map<string, DocsPage>();
  for (const path of files.keys()) {
    if (!path.startsWith(prefix) || !/\.mdx?$/.test(path)) continue;
    const sourcePath = path.slice(prefix.length);
    const source = contents(path);
    const findings = docsSafetyErrors(source, sourcePath, {
      allowed,
      allowPath: path,
    });
    if (findings.length) throw new Error(findings.join('\n'));

    const route = sourcePath.replace(/\.mdx?$/, '');
    if (pages.has(route)) throw new Error(`Duplicate docs route: ${route}`);
    const wikiPath = normalizeWikiPath(route);
    const row = classification.get(sourcePath);
    const { data } = splitWikiFrontmatter(source);
    const audience =
      typeof data.audience === 'string' ? data.audience.trim() : undefined;
    const page: DocsPage = {
      sourcePath,
      route,
      path: wikiPath,
      hash: sha256(source),
      source,
      title: typeof data.title === 'string' ? data.title : basename(route),
      position: navigation.get(route) ?? navigation.size,
      classification: row?.section,
      audience,
    };
    const held =
      row?.held ||
      row?.section === 'C' ||
      /^build\/(?:devops|development-tools)(?:\/|$)/.test(route);
    if (mode === 'public' && approval) {
      const approved = approval.pagesByPath.get(sourcePath);
      if (approved) {
        if (!row) {
          throw new Error(
            `Approved public page is missing from classification: ${sourcePath}`
          );
        }
        if (held || row.section !== 'A') {
          throw new Error(
            `Approved public page is not an eligible Section A entry: ${sourcePath}`
          );
        }
        if (changes.has(path)) {
          throw new Error(
            `Approved public page differs from classification base: ${sourcePath}`
          );
        }
        if (page.hash !== approved.sourceSha256) {
          throw new Error(
            `Approved public page digest mismatch at pinned source: ${sourcePath}`
          );
        }
        if (options.requireSourceAudiencePublic && audience !== 'public') {
          throw new Error(
            `Approved public page is missing source audience: public tag: ${sourcePath}`
          );
        }
        page.space = 'public-docs';
        page.allowUnimportedLinkText = approved.allowUnimportedLinkText;
        matchedApproved.add(sourcePath);
      } else if (!row) page.reason = 'Missing classification';
      else if (held) page.reason = 'Held by classification';
      else page.reason = 'Not approved for public-docs';
    } else if (!row) page.reason = 'Missing classification';
    else if (held) page.reason = 'Held by classification';
    else if (changes.has(path))
      page.reason = 'Source differs from classification base';
    else if (row.section === 'B' && /^(platform|build|reference)\//.test(route))
      page.space = 'developer-docs';
    else if (route.startsWith('platform/') && data.audience === 'users')
      page.space = 'platform-docs';
    else if (/^(build|reference)\//.test(route)) page.space = 'developer-docs';
    else page.reason = 'Outside pilot scope';
    if (
      page.space &&
      (wikiPath !== route || !wikiSourcePathSchema.safeParse(wikiPath).success)
    )
      throw new Error(
        `Docs route needs an explicit Wiki path mapping: ${route}`
      );
    pages.set(route, page);
  }
  if (approval) {
    for (const approvedPath of approval.pagesByPath.keys()) {
      if (!matchedApproved.has(approvedPath)) {
        throw new Error(
          `Approved public page is absent from source commit: ${approvedPath}`
        );
      }
    }
  }
  return {
    pages,
    redirects,
    classificationBase,
    classificationSha256,
    // Only an APPROVED run may tag files public; anything else stays a draft.
    publicAudience:
      approval?.status === 'APPROVED'
        ? ('public' as const)
        : ('draft' as const),
    absent: [...classification.keys()].filter(
      (source) => !files.has(prefix + source)
    ),
    asset(route: string) {
      const file = files.get(prefix + route);
      if (!file || file.mode === '120000' || /\.mdx?$/.test(route)) return;
      const data = execFileSync(
        'git',
        ['-C', root, 'cat-file', 'blob', file.oid],
        {
          maxBuffer: Math.max(file.bytes + 1, 1024),
        }
      );
      return { bytes: file.bytes, sha256: sha256(data) };
    },
  };
}

export type Inventory = ReturnType<typeof readInventory>;
