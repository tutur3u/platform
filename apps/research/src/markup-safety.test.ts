import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// Research shares the tuturuuu.com origin and its central session, so a
// script injected through ingested content would act as the signed-in user.
// Research never renders markup it did not author: no raw HTML sinks and no
// inline SVG. Icons come from @tuturuuu/icons components.
const APP_ROOT = join(import.meta.dirname, '..');
const SCANNED_DIRECTORIES = ['src', 'cloudflare'];
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mts|cts)$/u;
const EXCLUDED_FILE = /(?:\.test\.[cm]?[jt]sx?|routeTree\.gen\.ts)$/u;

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
];

function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return listSources(path);
    return SOURCE_FILE.test(entry.name) && !EXCLUDED_FILE.test(entry.name)
      ? [path]
      : [];
  });
}

function findMarkupSinks(source: string): string[] {
  return FORBIDDEN_MARKUP_SINKS.filter(({ pattern }) =>
    pattern.test(source)
  ).map(({ name }) => name);
}

describe('Research markup safety', () => {
  const sources = SCANNED_DIRECTORIES.flatMap((directory) =>
    listSources(join(APP_ROOT, directory))
  );

  it('scans the app sources', () => {
    expect(sources.length).toBeGreaterThan(20);
    expect(
      sources.some((path) => path.endsWith('home/next-step-hero.tsx'))
    ).toBe(true);
  });

  it('renders no raw HTML and no inline SVG anywhere in the app', () => {
    const findings = sources.flatMap((path) =>
      findMarkupSinks(readFileSync(path, 'utf8')).map(
        (sink) => `${relative(APP_ROOT, path)}: ${sink}`
      )
    );
    expect(findings).toEqual([]);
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
  ])('flags %s', (snippet) => {
    expect(findMarkupSinks(snippet)).not.toEqual([]);
  });
});
