import { parseWikiMarkdownFile } from '../../src/source/files';
import { extractWikiLinks } from '../../src/source/wikilinks';
import type { ConverterMode, Inventory } from './inventory';
import { classifyPresortDefault } from './presort';
import type { generateSeed, SeedFile } from './seed';

/** The per-page records of `manifest.json`. */
export function manifestPages(
  inventory: Inventory,
  seed: ReturnType<typeof generateSeed>,
  files: readonly SeedFile[],
  mode: ConverterMode
) {
  const bySource = new Map(files.map((file) => [file.sourcePath, file]));
  return [...inventory.pages.values()].map((page) => {
    const file = bySource.get(page.sourcePath);
    const blocked = seed.blocked.get(page.route);
    return {
      sourcePath: page.sourcePath,
      sourceSha256: page.hash,
      ...(mode === 'public' && {
        sourceAudience: page.audience ?? 'none',
        emittedAudience: file ? inventory.publicAudience : undefined,
      }),
      classification: page.classification,
      // Rule names only: a reviewer sees which pages to re-read, and the
      // matched text stays out of the receipt.
      presortMatches: classifyPresortDefault(page.source).matchedRules,
      intendedSpace: page.space,
      destination: file ? `${file.space}:${file.path}` : undefined,
      markdownSha256: file?.hash,
      anchors: file && [...file.anchors],
      links:
        file &&
        extractWikiLinks(parseWikiMarkdownFile(file.content).body).map(
          ({ space, path, fragment }) => ({
            space,
            path,
            fragment,
          })
        ),
      position: file && page.position,
      status: file ? 'importable' : blocked ? 'blocked' : 'skipped',
      reasons: blocked ?? (page.reason ? [page.reason] : undefined),
      plainTextLinks: file && seed.degraded.get(page.route),
      assets: seed.assets.get(page.route),
    };
  });
}
