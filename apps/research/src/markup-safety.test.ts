import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Research shares the tuturuuu.com origin and its central session, so a
// script injected through ingested content would act as the signed-in user.
// Research never renders markup it did not author: no raw HTML sinks, no
// inline SVG outside the one React-built path map, no Markdown or HTML
// renderer, and no DOM URL attribute from data outside the two components
// that pass it through safeExternalHref.
// The scan covers the app and the research-ui widgets it renders.
const APP_ROOT = join(import.meta.dirname, '..');
const REPO_ROOT = join(APP_ROOT, '..', '..');
const SCANNED_DIRECTORIES = [
  'apps/research/src',
  'apps/research/cloudflare',
  'packages/research-ui/src',
];
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mts|cts)$/u;
const EXCLUDED_FILE = /(?:\.test\.[cm]?[jt]sx?|routeTree\.gen\.ts)$/u;

/**
 * The only file that may draw inline SVG. Its elements are React-built from
 * computed numbers and its labels are text nodes; every other sink stays
 * banned there too.
 */
const INLINE_SVG_ALLOWED = new Set(['packages/research-ui/src/path-map.tsx']);

const FORBIDDEN_MARKUP_SINKS: ReadonlyArray<{
  name: string;
  pattern: RegExp;
}> = [
  { name: 'dangerouslySetInnerHTML', pattern: /dangerouslySetInnerHTML/u },
  { name: 'innerHTML', pattern: /\binnerHTML\b/u },
  { name: 'outerHTML', pattern: /\bouterHTML\b/u },
  { name: 'insertAdjacentHTML', pattern: /\binsertAdjacentHTML\b/u },
  { name: 'document.write', pattern: /\bdocument\s*\.\s*write(?:ln)?\b/u },
  {
    name: 'createContextualFragment',
    pattern: /\bcreateContextualFragment\b/u,
  },
  { name: 'DOMParser', pattern: /\bDOMParser\b/u },
  { name: 'iframe srcDoc', pattern: /\bsrcDoc\b/iu },
  { name: 'inline <svg>', pattern: /<svg[\s>/]/iu },
  { name: 'SVG data URL', pattern: /data:image\/svg\+xml/iu },
  // Ingested text renders as plain React text until the Security Desk has
  // reviewed a sanitizer (Desk note L1-2).
  {
    name: 'Markdown or HTML renderer',
    pattern:
      /(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](?:react-markdown|marked|markdown-it|micromark|showdown|remark(?:-[\w-]+)?|rehype(?:-[\w-]+)?|unified|mdast-util-[\w-]+|hast-util-[\w-]+|@mdx-js\/[\w-]+|html-react-parser|react-html-parser|htmr|dompurify|isomorphic-dompurify|sanitize-html|streamdown|@tuturuuu\/ui\/(?:markdown|codeblock))['"/]/u,
  },
];

/**
 * The only files that may pass an expression to a DOM URL attribute. Each
 * one runs the value through safeExternalHref; every other file renders
 * links through SafeLink (or a router Link), so data never reaches a DOM
 * URL attribute without the helper.
 */
const RAW_URL_ATTRIBUTE_ALLOWED = new Set([
  'packages/research-ui/src/safe-link.tsx',
  'packages/research-ui/src/source-snippet.tsx',
]);
const USES_SAFE_HREF = /\bsafeExternalHref\b/u;
/** DOM (HTML and SVG) attributes that take a URL, compared lowercased. */
const URL_ATTRIBUTES = new Set([
  'action',
  'background',
  'cite',
  'codebase',
  'data',
  'formaction',
  'href',
  'icon',
  'longdesc',
  'manifest',
  'ping',
  'poster',
  'src',
  'srcset',
  'usemap',
  'xlinkhref',
  'xlink:href',
]);
/** DOM elements a spread could hand a URL attribute to. */
const URL_ELEMENTS = new Set([
  'a',
  'area',
  'audio',
  'base',
  'blockquote',
  'button',
  'del',
  'embed',
  'form',
  'iframe',
  'image',
  'img',
  'input',
  'ins',
  'link',
  'object',
  'q',
  'script',
  'source',
  'track',
  'use',
  'video',
]);

/** Index just past the brace block that opens at `open`, quote-aware. */
function skipBraces(source: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < source.length; i++) {
    const char = source[i];
    if (quote) {
      if (char === '\\') i++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') quote = char;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return i + 1;
  }
  return source.length;
}

/**
 * Lowercase JSX elements whose URL attribute is an expression, or that
 * spread props onto an element that takes URLs. Attributes are walked one
 * by one with balanced braces, so arrow functions (`=>`), nested JSX,
 * template literals and line breaks inside earlier attributes cannot end the
 * tag early.
 */
function rawUrlAttributes(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/<([a-z][\w.:-]*)(?=[\s/>])/gu)) {
    const tag = match[1]!;
    let i = match.index + match[0].length;
    while (i < source.length) {
      while (/\s/u.test(source[i] ?? '')) i++;
      const char = source[i];
      if (char === undefined || char === '>') break;
      if (char === '/' && source[i + 1] === '>') break;
      if (char === '{') {
        const end = skipBraces(source, i);
        if (/^\{\s*\.\.\./u.test(source.slice(i, end)) && URL_ELEMENTS.has(tag))
          found.push(`<${tag}> spread props`);
        i = end;
        continue;
      }
      const name = /^[\w:-]+/u.exec(source.slice(i))?.[0];
      if (!name) break;
      i += name.length;
      while (/\s/u.test(source[i] ?? '')) i++;
      if (source[i] !== '=') continue;
      i++;
      while (/\s/u.test(source[i] ?? '')) i++;
      const value = source[i];
      if (value === '{') {
        if (URL_ATTRIBUTES.has(name.toLowerCase()))
          found.push(`<${tag} ${name}={...}>`);
        i = skipBraces(source, i);
      } else if (value === '"' || value === "'") {
        i = source.indexOf(value, i + 1) + 1 || source.length;
      } else break;
    }
  }
  return found;
}

function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return SOURCE_FILE.test(entry.name) && !EXCLUDED_FILE.test(entry.name)
      ? [path]
      : [];
  });
}

function findMarkupSinks(source: string, path = ''): string[] {
  const sinks = FORBIDDEN_MARKUP_SINKS.filter(
    ({ name, pattern }) =>
      pattern.test(source) &&
      !(name === 'inline <svg>' && INLINE_SVG_ALLOWED.has(path))
  ).map(({ name }) => name);
  const raw = rawUrlAttributes(source);
  if (raw.length && !RAW_URL_ATTRIBUTE_ALLOWED.has(path))
    sinks.push(...raw.map((target) => `raw URL attribute ${target}`));
  else if (raw.length && !USES_SAFE_HREF.test(source))
    sinks.push('link target without safeExternalHref');
  return sinks;
}

describe('Research markup safety', () => {
  const sources = SCANNED_DIRECTORIES.flatMap((directory) =>
    listSources(join(REPO_ROOT, directory))
  );
  const repoPath = (path: string) => relative(REPO_ROOT, path);

  it('scans the app and the research-ui widgets', () => {
    expect(sources.length).toBeGreaterThan(40);
    const scanned = new Set(sources.map(repoPath));
    for (const expected of [
      'apps/research/src/components/home/next-step-hero.tsx',
      'apps/research/src/components/review/review-screen.tsx',
      'apps/research/src/components/review/review-stage.tsx',
      'apps/research/src/components/explore/explore-screen.tsx',
      'apps/research/src/components/explore/answer-card.tsx',
      'apps/research/src/components/explore/related-findings.tsx',
      'packages/research-ui/src/review-card.tsx',
      'packages/research-ui/src/source-snippet.tsx',
      'packages/research-ui/src/evidence-list.tsx',
      'packages/research-ui/src/review-fix-form.tsx',
      'packages/research-ui/src/ask-box.tsx',
      'packages/research-ui/src/safe-link.tsx',
      ...INLINE_SVG_ALLOWED,
      ...RAW_URL_ATTRIBUTE_ALLOWED,
    ])
      expect(scanned.has(expected), expected).toBe(true);
    expect(scanned.has('packages/research-ui/src/shortcuts.test.ts')).toBe(
      false
    );
  });

  it('renders no raw HTML, renderer or unchecked link target anywhere', () => {
    const findings = sources.flatMap((path) =>
      findMarkupSinks(readFileSync(path, 'utf8'), repoPath(path)).map(
        (sink) => `${repoPath(path)}: ${sink}`
      )
    );
    expect(findings).toEqual([]);
  });

  it('allows inline SVG in the path map only', () => {
    const svgFiles = sources
      .filter((path) => /<svg[\s>/]/iu.test(readFileSync(path, 'utf8')))
      .map(repoPath);
    expect(svgFiles).toEqual([...INLINE_SVG_ALLOWED]);
  });

  it.each([
    ['<div dangerouslySetInnerHTML={{ __html: body }} />'],
    ['node.innerHTML = body;'],
    ['node.outerHTML = body;'],
    ["node.insertAdjacentHTML('beforeend', body);"],
    ['document.write(body);'],
    ['range.createContextualFragment(body);'],
    ["new DOMParser().parseFromString(body, 'text/html');"],
    ['<iframe srcDoc={body} />'],
    ['<svg viewBox="0 0 1 1">{shape}</svg>'],
    ['<img src={`data:image/svg+xml;utf8,${body}`} />'],
    ["import ReactMarkdown from 'react-markdown';"],
    ["import { marked } from 'marked';"],
    ["import MarkdownIt from 'markdown-it';"],
    ["import remarkGfm from 'remark-gfm';"],
    ["import rehypeRaw from 'rehype-raw';"],
    ["import parse from 'html-react-parser';"],
    ["import DOMPurify from 'dompurify';"],
    ["const { Streamdown } = await import('streamdown');"],
    ["import { MemoizedReactMarkdown } from '@tuturuuu/ui/markdown';"],
    ['<a href={document.link}>open</a>'],
    ['<img src={attachment.url} />'],
    ['<a\n  className="x"\n  href={email.link}\n>open</a>'],
    ['<iframe src={preview.url} />'],
    ['<a onClick={() => open(x)} href={raw}>open</a>'],
    ['<a\n  onClick={() => {\n    track();\n  }}\n  href={raw}\n>open</a>'],
    ['<a title={`${a}>${b}`} href={raw}>open</a>'],
    ['<a {...linkProps}>open</a>'],
    ['<img alt="" {...imageProps} />'],
    ['<button formAction={target}>go</button>'],
    ['<form action={target} />'],
    ['<use xlinkHref={symbol} />'],
    ['<image href={figure.url} />'],
    ['<img srcSet={sources} />'],
    ['<video poster={still} />'],
  ])('flags %s', (snippet) => {
    expect(findMarkupSinks(snippet)).not.toEqual([]);
  });

  it('flags a raw URL attribute even in a file that imports the helper', () => {
    expect(
      findMarkupSinks(
        'const safe = safeExternalHref(value); <a onClick={() => go()} href={raw}>open</a>',
        'apps/research/src/components/explore/answer-card.tsx'
      )
    ).toEqual(['raw URL attribute <a href={...}>']);
  });

  it('accepts link targets only in the helper-backed components', () => {
    for (const path of RAW_URL_ATTRIBUTE_ALLOWED)
      expect(
        findMarkupSinks(
          'const safe = safeExternalHref(value); <a href={safe}>open</a>',
          path
        )
      ).toEqual([]);
    expect(
      findMarkupSinks(
        '<a href={value}>open</a>',
        'packages/research-ui/src/safe-link.tsx'
      )
    ).toEqual(['link target without safeExternalHref']);
    expect(
      findMarkupSinks('<a href="#facts" onClick={() => go()}>x</a>')
    ).toEqual([]);
    expect(findMarkupSinks('<div {...props} />')).toEqual([]);
    expect(findMarkupSinks('if (a <b && c > d) go();')).toEqual([]);
    expect(findMarkupSinks('<Empty action={<Button />} />')).toEqual([]);
    expect(
      findMarkupSinks('<SafeLink href={hop.source.href}>x</SafeLink>')
    ).toEqual([]);
    expect(
      findMarkupSinks('<svg />', 'packages/research-ui/src/path-map.tsx')
    ).toEqual([]);
    expect(
      findMarkupSinks('<svg />', 'packages/research-ui/src/review-card.tsx')
    ).toEqual(['inline <svg>']);
  });
});
