import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const routesDir = join(dirname(fileURLToPath(import.meta.url)), '../routes');

/** The splitter the Start plugin runs, resolved the way the build resolves it. */
async function loadSplitter() {
  let require = createRequire(import.meta.url);
  for (const name of [
    '@tanstack/react-start',
    '@tanstack/start-plugin-core',
    '@tanstack/router-plugin',
  ])
    require = createRequire(require.resolve(`${name}/package.json`));
  const root = dirname(require.resolve('@tanstack/router-plugin/package.json'));
  return import(
    pathToFileURL(join(root, 'dist/esm/core/code-splitter/compilers.js')).href
  ) as Promise<{
    compileCodeSplitReferenceRoute: (options: object) => {
      code: string;
    } | null;
    detectCodeSplitGroupingsFromRoute: (options: object) => {
      groupings: string[][] | undefined;
    };
  }>;
}

const START_DEFAULT_GROUPINGS = [
  ['component'],
  ['errorComponent'],
  ['notFoundComponent'],
];

describe('Meet page routes', () => {
  const pages = readdirSync(routesDir).filter(
    (file) => /\.tsx$/u.test(file) && file !== '__root.tsx'
  );

  it('covers every page route', () => {
    expect(pages.sort()).toEqual(['$.tsx', 'index.tsx']);
  });

  // A lazy route component reloads the document when its chunk is missing,
  // which drops a participant out of a live call after a deploy.
  it.each(pages)('%s ships without a lazy route chunk', async (file) => {
    const splitter = await loadSplitter();
    const filename = join(routesDir, file);
    const code = readFileSync(filename, 'utf8');
    const { groupings } = splitter.detectCodeSplitGroupingsFromRoute({
      code,
      filename,
    });
    const compiled = splitter.compileCodeSplitReferenceRoute({
      code,
      filename,
      id: filename,
      codeSplitGroupings: groupings ?? START_DEFAULT_GROUPINGS,
      targetFramework: 'react',
      addHmr: false,
    });

    expect(groupings).toEqual([]);
    expect(compiled?.code ?? code).not.toMatch(
      /lazyRouteComponent|lazyFn|tsr-split/u
    );
  });
});
