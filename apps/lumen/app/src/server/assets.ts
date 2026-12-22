import { join } from 'node:path';
import tailwind from 'bun-plugin-tailwind';

export interface Assets {
  [path: string]: { body: string | Blob; type: string };
}

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Lumen</title>
    <link rel="icon" type="image/svg+xml" href="/assets/lumen.svg" />
    <link rel="stylesheet" href="/assets/app.css" />
  </head>
  <body class="bg-background text-foreground antialiased">
    <div id="root"></div>
    <script type="module" src="/assets/app.js"></script>
  </body>
</html>
`;

/** Bundles the UI in memory at start, so there is no separate build step. */
let assetsPromise: Promise<Assets> | undefined;

export function buildAssets(): Promise<Assets> {
  return assetsPromise ??= compileAssets().catch((error) => {
    assetsPromise = undefined;
    throw error;
  });
}

export async function compileAssets(standalone = false): Promise<Assets> {
  const result = await Bun.build({
    entrypoints: [
      join(import.meta.dir, '..', 'ui', 'main.tsx'),
      join(import.meta.dir, '..', 'retrieval', 'worker.ts'),
    ],
    target: 'browser',
    loader: { '.woff2': 'file', '.woff': 'file', '.ttf': 'file', '.wasm': 'file' },
    splitting: true,
    naming: { entry: '[name].[ext]', chunk: '[name]-[hash].[ext]', asset: '[name]-[hash].[ext]' },
    minify: true,
    // Compiles the Tuturuuu design system (Tailwind CSS) into the one stylesheet.
    plugins: [tailwind],
    define: { LUMEN_STANDALONE: String(standalone), 'process.env.NODE_ENV': '"production"' },
  });
  if (!result.success) {
    throw new AggregateError(result.logs, 'The user interface failed to build');
  }
  const assets: Assets = { '/': { body: HTML, type: 'text/html; charset=utf-8' } };
  const types: Record<string, string> = {
    css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8',
    png: 'image/png', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', wasm: 'application/wasm',
  };
  for (const output of result.outputs) {
    const name = output.path.split('/').at(-1)!;
    const type = types[name.split('.').at(-1)!];
    if (type) assets[`/assets/${name === 'main.js' ? 'app.js' : name === 'main.css' ? 'app.css' : name}`] = { body: output, type };
  }
  assets['/assets/lumen.svg'] = {
    body: Bun.file(join(import.meta.dir, '..', 'ui', 'brand', 'lumen.svg')), type: 'image/svg+xml',
  };
  for (const name of ['light', 'dark', 'transparent', 'light-rounded', 'dark-rounded']) {
    assets[`/assets/tuturuuu-${name}.png`] = {
      body: Bun.file(join(import.meta.dir, '..', 'ui', 'brand', `${name}.png`)), type: 'image/png',
    };
  }
  return assets;
}
