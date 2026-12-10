import { parseSource } from '../../src/markdown-format';
import { parseWikiMarkdown } from '../../src/markdown-import';
import { scanPublicSafety } from '../../src/safety';
import {
  parseWikiMarkdownFile,
  stringifyWikiMarkdownFile,
} from '../../src/source/files';
import { wikiImportPayloadSchema } from '../../src/source/schemas';
import { extractWikiLinks, rewriteWikiLinks } from '../../src/source/wikilinks';
import { docsSafetyErrors } from '../../../../scripts/docs-audit.js';
import { convertDocsMarkdown, nodeText, wikiAnchors } from './convert';
import { type DocsPage, type Inventory, type Space, sha256 } from './inventory';
import { type Asset, createLinkResolver } from './links';

const parentPath = (path: string) =>
  path.slice(0, Math.max(0, path.lastIndexOf('/')));

export type SeedFile = {
  space: Space;
  path: string;
  sourcePath?: string;
  hash: string;
  content: string;
  anchors: Set<string>;
};

function formatPage(
  page: {
    space: Space;
    path: string;
    position: number;
    title: string;
    body: string;
    sourcePath?: string;
  },
  audience: Inventory['publicAudience'],
  publicWikiPaths?: ReadonlySet<string>
): SeedFile {
  const title = page.title.trim();
  const baseContent = stringifyWikiMarkdownFile({ ...page, title });
  const content =
    page.space === 'public-docs'
      ? baseContent.replace(/\n---\n/, `\naudience: ${audience}\n---\n`)
      : baseContent;
  const parsed = parseWikiMarkdownFile(content);
  const label = page.sourcePath ?? page.path;
  if (
    parsed.path !== page.path ||
    parsed.title !== title ||
    !title ||
    parsed.position !== page.position ||
    parsed.body !== page.body ||
    (page.space === 'public-docs' && parsed.frontmatter.audience !== audience)
  )
    throw new Error('Wiki front matter did not round-trip');

  wikiImportPayloadSchema.parse({
    pages: [
      {
        body: parsed.body,
        path: parsed.path,
        position: parsed.position,
        title,
      },
    ],
  });
  const rendered = rewriteWikiLinks(parsed.body, ({ path }) =>
    page.space === 'public-docs'
      ? `https://tuturuuu.com/wiki/tuturuuu/${path}`
      : 'https://example.com'
  );
  const visible = nodeText(parseSource(rendered, 'markdown'));
  const errors = [
    ...docsSafetyErrors(content, label),
    ...docsSafetyErrors(visible, label),
  ];
  const safety = [
    ...scanPublicSafety(
      {
        type: 'doc',
        ...(visible && {
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: visible }] },
          ],
        }),
      },
      undefined,
      { title }
    ),
    ...(page.space === 'public-docs'
      ? scanPublicSafety(
          parseWikiMarkdown(rendered, { format: 'markdown' }).body,
          new Map(
            [...(publicWikiPaths ?? [])].map(
              (wikiPath) => [`/wiki/tuturuuu/${wikiPath}`, 'public'] as const
            )
          ),
          { title }
        )
      : []),
  ];
  errors.push(...safety.map(({ rule }) => `Wiki safety (${rule}): ${label}`));
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  return {
    space: page.space,
    path: page.path,
    sourcePath: page.sourcePath,
    hash: sha256(content),
    content,
    anchors: wikiAnchors(rendered),
  };
}

export function generateSeed(inventory: Inventory, allowPlainText: boolean) {
  const available = new Set(
    [...inventory.pages.values()]
      .filter((page) => page.space !== undefined)
      .map((page) => page.route)
  );
  const blocked = new Map<string, string[]>();
  const candidates = new Map<string, SeedFile>();
  const assetCache = new Map<string, ReturnType<Inventory['asset']>>();
  const assets = new Map<string, Asset[]>();
  const degraded = new Map<string, string[]>();

  function cachedAsset(route: string) {
    if (!assetCache.has(route)) assetCache.set(route, inventory.asset(route));
    return assetCache.get(route);
  }

  function hold(page: DocsPage, reasons: string[]) {
    candidates.delete(page.route);
    blocked.set(page.route, reasons);
  }

  function convert(
    page: DocsPage & { space: Space },
    anchors?: ReadonlyMap<string, Set<string>>
  ) {
    const links = createLinkResolver(
      inventory,
      page,
      available,
      anchors,
      allowPlainText || page.allowUnimportedLinkText === true,
      cachedAsset
    );
    try {
      const body = convertDocsMarkdown(
        page.source,
        page.sourcePath.endsWith('.mdx') ? 'mdx' : 'markdown',
        links.resolve
      );
      if (!body.trim()) throw new Error('Page has no static body');
      const publicWikiPaths =
        page.space === 'public-docs'
          ? new Set(
              [...available]
                .map((route) => inventory.pages.get(route))
                .filter(
                  (candidate): candidate is DocsPage =>
                    candidate?.space === 'public-docs'
                )
                .map((candidate) => candidate.path)
            )
          : undefined;
      const file = formatPage(
        { ...page, body },
        inventory.publicAudience,
        publicWikiPaths
      );
      const written = extractWikiLinks(body);
      const expected = new Set(
        links.edges.map(
          ({ target, anchor }) =>
            `${target.space}:${target.path}#${anchor ?? ''}`
        )
      );
      for (const { space, path, fragment } of written) {
        const key = `${space}:${path}#${fragment ? `wiki-heading-${fragment}` : ''}`;
        if (!expected.has(key))
          throw new Error('Wiki link outside the planned docs graph');
      }
      if (written.length !== links.edges.length)
        throw new Error('Wiki link did not survive Markdown conversion');
      if (links.blockers.size) hold(page, [...links.blockers]);
      else {
        candidates.set(page.route, file);
        if (links.fallback.size) degraded.set(page.route, [...links.fallback]);
      }
    } catch (error) {
      // Parser and schema errors can include input values. Only known
      // converter diagnostics and redacted scanner locations enter receipts.
      const message = error instanceof Error ? error.message : '';
      const safe =
        /^(?:Line \d+:|(?:Public|Wiki)[ -]safety \(|Wiki link |Wiki front matter |Page has no static body|Unsupported |Destination |Unsafe destination|Docs redirect loop|Asset is absent|External Wiki URL)/.test(
          message
        );
      hold(page, [
        ...links.blockers,
        safe ? message : 'Invalid Markdown, destination or Wiki payload',
      ]);
    }
    assets.set(page.route, links.assets);
  }

  function run(anchors?: ReadonlyMap<string, Set<string>>) {
    for (const route of available) {
      const page = inventory.pages.get(route);
      if (!page?.space) throw new Error('Missing eligible page');
      // Only real documents constrain hierarchy. Directory-only parents are
      // generated once the surviving graph and navigation order are known.
      for (
        let parent = parentPath(route);
        parent;
        parent = parentPath(parent)
      ) {
        const sourceParent = inventory.pages.get(parent);
        if (
          sourceParent &&
          (sourceParent.space !== page.space || !available.has(parent))
        )
          hold(page, [
            `Unavailable parent document: ${sourceParent.sourcePath}`,
          ]);
      }
      if (!blocked.has(route)) convert({ ...page, space: page.space }, anchors);
    }
    for (const route of blocked.keys()) available.delete(route);
  }

  run();
  // Recheck against surviving targets and their actual headings. Removing one
  // page can invalidate inbound links on the next pass. The opt-in fallback
  // keeps original labels as plain text, which can also change heading IDs.
  const states = new Set<string>();
  for (;;) {
    const anchors = new Map(
      [...candidates].map(([route, file]) => [route, file.anchors])
    );
    const before = [...candidates.values()].map(({ hash }) => hash).join(':');
    if (states.has(before)) throw new Error('Docs link graph did not converge');
    states.add(before);
    const count = available.size;
    run(anchors);
    if (
      count === available.size &&
      before === [...candidates.values()].map(({ hash }) => hash).join(':')
    )
      break;
  }

  const files = new Map<string, SeedFile>();
  const parents = new Map<
    string,
    { space: Space; path: string; position: number }
  >();
  for (const [route, file] of candidates) {
    files.set(`${file.space}:${file.path}`, file);
    const position = inventory.pages.get(route)!.position;
    for (let path = parentPath(file.path); path; path = parentPath(path)) {
      const key = `${file.space}:${path}`;
      const existing = parents.get(key);
      if (!existing || existing.position > position)
        parents.set(key, { space: file.space, path, position });
    }
  }
  for (const [key, parent] of parents) {
    if (files.has(key)) continue;
    const title = parent.path
      .split('/')
      .at(-1)!
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
    files.set(
      key,
      formatPage({ ...parent, title, body: '' }, inventory.publicAudience)
    );
  }
  validateGraph([...files.values()]);
  return { blocked, files: [...files.values()], assets, degraded };
}

export function validateGraph(files: readonly SeedFile[]) {
  const paths = new Map(
    files.map((file) => [`${file.space}:${file.path}`, file])
  );
  if (paths.size !== files.length) throw new Error('Duplicate Wiki page path');
  for (const file of files) {
    const parsed = parseWikiMarkdownFile(file.content);
    const parent = parentPath(parsed.path);
    if (
      parsed.path !== file.path ||
      (parent && !paths.has(`${file.space}:${parent}`))
    )
      throw new Error(
        `Invalid Wiki path or parent: ${file.space}:${file.path}`
      );
    for (const link of extractWikiLinks(parsed.body)) {
      const targetSpace = link.space ?? file.space;
      const target = paths.get(`${targetSpace}:${link.path}`);
      if (
        !target ||
        (file.space === 'platform-docs' && targetSpace === 'developer-docs') ||
        (file.space === 'public-docs' && targetSpace !== 'public-docs') ||
        (link.fragment && !target.anchors.has(`wiki-heading-${link.fragment}`))
      )
        throw new Error(
          `Unresolved or inaccessible Wiki link: ${file.space}:${file.path}`
        );
    }
  }
}
