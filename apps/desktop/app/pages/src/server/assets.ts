import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import tailwind from 'bun-plugin-tailwind';
import { sampleAssets } from '../samples/assets';
import { FRAME_HTML, PDF_FRAME } from '../ui/files/pdf-frame';
import { PDF_WORKER } from '../ui/files/pdf-limits';
import { CANVAS_FILES } from '../ui/routes/whiteboards/place';
import { bundledStyles } from './bundled-styles';

export interface Assets {
  [path: string]: { body: string | Blob; type: string };
}

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="color-scheme" content="light dark" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Tuturuuu</title>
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
  return (assetsPromise ??= compileAssets().catch((error) => {
    assetsPromise = undefined;
    throw error;
  }));
}

/** Moves the fonts of formulas out of the stylesheet. Most pages show no formula, and the browser asks for a font when it does. */
export function mathFonts(css: string, assets: Assets) {
  return css.replace(/@font-face\s*{[^}]*}/g, (face) => {
    const font =
      /font-family:\s*["']?KaTeX/.test(face) &&
      face.match(/url\(["']?data:font\/woff2;base64,([A-Za-z0-9+/=]+)["']?\)/);
    if (!font) return face;
    const bytes = Buffer.from(font[1]!, 'base64');
    const path = `/assets/math-${Bun.hash(bytes).toString(36)}.woff2`;
    assets[path] = { body: new Blob([bytes]), type: 'font/woff2' };
    // Every browser that runs Lumen reads woff2, so the older formats are never asked for.
    return face.replace(
      /src:[^;}]*(?:;base64,[^;}]*)*/,
      `src:url(${path})format("woff2")`
    );
  });
}

/** `seen` is told which files went into the bundle. */
export async function compileAssets(
  standalone = false,
  seen?: (files: string[]) => void
): Promise<Assets> {
  const result = await Bun.build({
    entrypoints: [
      join(import.meta.dir, '..', 'ui', 'main.tsx'),
      join(import.meta.dir, '..', 'retrieval', 'worker.ts'),
    ],
    target: 'browser',
    loader: {
      '.woff2': 'file',
      '.woff': 'file',
      '.ttf': 'file',
      '.wasm': 'file',
    },
    splitting: true,
    naming: {
      entry: '[name].[ext]',
      chunk: '[name]-[hash].[ext]',
      asset: '[name]-[hash].[ext]',
    },
    minify: true,
    metafile: true,
    // Compiles the Tuturuuu design system (Tailwind CSS) into the one stylesheet.
    plugins: [bundledStyles, tailwind],
    // Bun would write the folder of this build into code that asks for its own, and with it the name of whoever built the app. Only Node reads it, and no page is Node.
    define: {
      LUMEN_STANDALONE: String(standalone),
      DESKTOP_PAGES_BUN: JSON.stringify(Bun.version),
      'process.env.NODE_ENV': '"production"',
      __dirname: '"/"',
      __filename: '"/page.js"',
    },
  });
  if (!result.success) {
    throw new AggregateError(result.logs, 'The user interface failed to build');
  }
  seen?.(Object.keys(result.metafile!.inputs));
  const nameOf = (path: string) => path.split('/').at(-1)!;
  const files = new Map(
    Object.entries(result.metafile!.outputs).map(([path, output]) => [
      nameOf(path),
      output,
    ])
  );
  const start = new Set<string>();
  const follow = (file: string) => {
    for (const { path, kind } of files.get(file)?.imports ?? []) {
      const next = nameOf(path);
      if (kind !== 'import-statement' || !files.has(next) || start.has(next))
        continue;
      start.add(next);
      follow(next);
    }
  };
  follow('main.js');
  // Named in the page, the files of the start are read side by side instead of one finding the next.
  const links = [...start]
    .map((file) => `    <link rel="modulepreload" href="/assets/${file}" />\n`)
    .join('');
  const assets: Assets = {
    '/': {
      body: HTML.replace('  </head>', `${links}  </head>`),
      type: 'text/html; charset=utf-8',
    },
  };
  const types: Record<string, string> = {
    css: 'text/css; charset=utf-8',
    js: 'text/javascript; charset=utf-8',
    png: 'image/png',
    woff2: 'font/woff2',
    woff: 'font/woff',
    ttf: 'font/ttf',
    wasm: 'application/wasm',
  };
  for (const output of result.outputs) {
    const name = nameOf(output.path);
    const type = types[name.split('.').at(-1)!];
    if (type)
      assets[
        `/assets/${name === 'main.js' ? 'app.js' : name === 'main.css' ? 'app.css' : name}`
      ] = {
        body:
          name === 'main.css'
            ? new Blob([mathFonts(await output.text(), assets)])
            : output,
        type,
      };
  }
  // In one piece, because the frame it runs in may load nothing, and as a plain script: Electron does not start a module out of the memory of a frame that has no address.
  const pdf = await Bun.build({
    entrypoints: [join(import.meta.dir, '..', 'ui', 'files', 'pdf-worker.ts')],
    target: 'browser',
    format: 'iife',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': '""' },
    banner: '"use strict";',
  });
  if (!pdf.success)
    throw new AggregateError(pdf.logs, 'The PDF reader failed to build');
  assets[PDF_WORKER] = { body: pdf.outputs[0]!, type: types.js! };
  assets[PDF_FRAME] = { body: FRAME_HTML, type: 'text/html; charset=utf-8' };
  assets['/assets/lumen.svg'] = {
    body: Bun.file(join(import.meta.dir, '..', 'ui', 'brand', 'lumen.svg')),
    type: 'image/svg+xml',
  };
  const makers = join(import.meta.dir, '..', 'ui', 'brand', 'makers');
  for (const name of readdirSync(makers))
    if (name.endsWith('.svg'))
      assets[`/assets/maker-${name}`] = {
        body: Bun.file(join(makers, name)),
        type: 'image/svg+xml',
      };
  for (const name of [
    'light',
    'dark',
    'transparent',
    'light-rounded',
    'dark-rounded',
  ]) {
    assets[`/assets/tuturuuu-${name}.png`] = {
      body: Bun.file(join(import.meta.dir, '..', 'ui', 'brand', `${name}.png`)),
      type: 'image/png',
    };
  }
  // The canvas asks for its styles and fonts by address. Its Chinese handwriting is 12.8 MB, so such text gets a font of the computer.
  const canvas = dirname(
    Bun.resolveSync('@excalidraw/excalidraw', import.meta.dir)
  );
  for (const path of [
    'index.css',
    ...new Bun.Glob('fonts/**/*.woff2').scanSync(canvas),
  ]) {
    if (!path.includes('Xiaolai'))
      assets[`${CANVAS_FILES}${path}`] = {
        body: Bun.file(join(canvas, path)),
        type: types[path.split('.').at(-1)!]!,
      };
  }
  Object.assign(assets, sampleAssets());
  // Bun names its files in another order in every build. In the order of their addresses, two builds of the same source are the same bytes.
  return Object.fromEntries(
    Object.keys(assets)
      .sort()
      .map((path) => [path, assets[path]!])
  );
}
