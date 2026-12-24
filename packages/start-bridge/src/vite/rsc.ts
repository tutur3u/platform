import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { esmExternalRequirePlugin } from 'vite';

/**
 * Environment-aware resolution for RSC mode. Vite aliases are global, so the
 * specifiers whose server-component behaviour differs from the client
 * resolve here instead: in the `rsc` environment `next/navigation`,
 * `next-intl` and `next-intl/navigation` get server variants; everywhere else
 * the router-mode shims.
 * `next/font/*` resolves to inert font objects (fonts load from CSS).
 */
const own = (path: string) =>
  fileURLToPath(new URL(`../${path}`, import.meta.url));

/** Packages that must resolve once, from the app root, in RSC mode. */
export const RSC_RUNTIME_DEDUPE = ['@vitejs/plugin-rsc'] as const;

const BRIDGE_NAVIGATION = '@tuturuuu/start-bridge/next/navigation';

const FONT_PREFIX = '\0tuturuuu-start-bridge-font:';

/** Export conditions and built-ins of a Cloudflare Worker environment. */
const WORKER_CONDITIONS = ['workerd', 'worker', 'module', 'browser'];
// Node built-ins, bare or `node:`-prefixed, served by workerd's nodejs_compat.
const NODE_BUILTIN = new RegExp(
  `^(?:node:)?(?:${builtinModules.join('|')})$`,
  'u'
);
const CLOUDFLARE_BUILTINS = [
  'cloudflare:email',
  'cloudflare:node',
  'cloudflare:sockets',
  'cloudflare:workers',
  'cloudflare:workflows',
];

/**
 * Bundled CommonJS `require('tty')` (googleapis, debug, ...) becomes an ESM
 * import of the built-in, served by workerd's `nodejs_compat`, instead of a
 * `require` stub that throws when the Worker loads the module.
 */
const nodeBuiltinRequirePlugin = () =>
  esmExternalRequirePlugin({
    external: [NODE_BUILTIN],
    skipDuplicateCheck: true,
  });

export interface StartBridgeNodeBuiltinsOptions {
  /** Worker-bundled environments to convert (default `['ssr']`). */
  environments?: readonly string[];
}

/**
 * Opt-in for apps whose Worker code runs in a non-rsc environment (native
 * SSR, `rsc: { enabled: false }`): applies the rsc environment's built-in
 * `require` conversion there. `startBridgeRscPlugin` already covers `rsc`.
 */
export function startBridgeNodeBuiltinsPlugin(
  options: StartBridgeNodeBuiltinsOptions = {}
) {
  const environments = new Set(options.environments ?? ['ssr']);
  return {
    name: 'tuturuuu-start-bridge:node-builtins',
    configEnvironment(name: string) {
      if (!environments.has(name)) return null;
      return {
        build: { rollupOptions: { plugins: [nodeBuiltinRequirePlugin()] } },
      };
    },
  };
}

export function importedNames(source: string, specifier: string) {
  const escaped = specifier.replace(/[.*+?^${}()|[\]\\/]/gu, '\\$&');
  const names = new Set<string>();
  const pattern = new RegExp(
    `import\\s+([^'";]+?)\\s+from\\s*['"]${escaped}['"]`,
    'gu'
  );
  for (const match of source.matchAll(pattern)) {
    const clause = match[1] ?? '';
    const open = clause.indexOf('{');
    const close = clause.indexOf('}', open + 1);
    const named =
      open >= 0 && close > open ? clause.slice(open + 1, close) : undefined;
    for (const part of named?.split(',') ?? []) {
      const name = part
        .trim()
        .replace(/^type\s+/u, '')
        .split(/\s+/u, 1)[0];
      if (name && /^[A-Za-z_$][\w$]*$/u.test(name)) names.add(name);
    }
    if (/^[A-Za-z_$][\w$]*(?:\s*,|$)/u.test(clause.trim()))
      names.add('default');
  }
  return [...names].sort();
}

export function fontModule(names: readonly string[]) {
  const lines = [
    'const font = (family) => () => ({ className: "", variable: "", style: { fontFamily: family } });',
  ];
  for (const name of names)
    lines.push(
      name === 'default'
        ? 'export default font("inherit");'
        : `export const ${name} = font(${JSON.stringify(name.replace(/_/gu, ' '))});`
    );
  return `${lines.join('\n')}\n`;
}

export interface StartBridgeRscPluginOptions {
  navigation?: 'router' | 'document';
  /**
   * Extra `rsc` environment entries (name to module URL or absolute path).
   * Route handlers belong there, loaded from the Worker with
   * `import.meta.viteRsc.loadModule('rsc', name)`: `server-only` is valid
   * only in `rsc`, while the Worker entry is bundled in `ssr`. The page
   * registry belongs there too, so plugin-rsc's scan reaches every page (and
   * the client components and `'use server'` modules they import) before
   * Start's server-function resolver is populated.
   */
  rscEntries?: Readonly<Record<string, string | URL>>;
}

const RSC_GUARDED_ENVIRONMENTS = new Set(['client', 'ssr', 'rsc']);
// Absolute filesystem paths only: virtual and proxy ids (`\0commonjs-proxy:…`,
// `file://…`) name the same install and must not count as another one.
const RSC_RUNTIME_ROOT =
  /^((?:[A-Za-z]:)?\/[^:]*\/node_modules\/@vitejs\/plugin-rsc)\//u;

/** Distinct `@vitejs/plugin-rsc` install roots among bundled module ids. */
export function rscRuntimeRoots(ids: Iterable<string>): string[] {
  const roots = new Set<string>();
  for (const id of ids) {
    const match = RSC_RUNTIME_ROOT.exec(
      id.replaceAll('\\', '/').replace(/^\0/u, '').split('?')[0] ?? ''
    );
    if (match?.[1]) roots.add(match[1]);
  }
  return [...roots].sort();
}

interface BundleContext {
  environment?: { name: string };
  getModuleIds(): IterableIterator<string>;
  error(message: string): never;
}

interface ResolveContext {
  environment?: { name: string };
  resolve?: (
    source: string,
    importer?: string,
    options?: { skipSelf?: boolean }
  ) => Promise<{ id: string } | null>;
}

interface RenderContext {
  environment?: { name: string };
  emitFile(file: {
    type: 'asset';
    name: string;
    originalFileName: string;
    source: Uint8Array;
  }): string;
  getFileName(referenceId: string): string;
}

/**
 * Wasm and binary data imported as modules, as Wrangler's CompiledWasm and
 * Data rules load them (`next/og`'s Workers port imports `resvg.wasm`,
 * `yoga.wasm` and its fallback font as `*.ttf.bin` and awaits their
 * contents). The rsc build is not a Cloudflare environment, so it mirrors
 * @cloudflare/vite-plugin's additional modules: the import stays external,
 * the file is emitted beside the chunk, and Wrangler's default module rules
 * type it at runtime.
 */
const BINARY_MODULE = /\.(?:wasm(?:\?module)?|bin)$/u;
const BINARY_MARKER = '__TUTURUUU_BRIDGE_BINARY_MODULE__';
const BINARY_REFERENCE = new RegExp(
  `${BINARY_MARKER}(.+?)${BINARY_MARKER}`,
  'gu'
);

const binaryReference = (file: string) =>
  `${BINARY_MARKER}${file}${BINARY_MARKER}`;

const BUILD_ASSETS_MANIFEST_NAME = '__vite_rsc_assets_manifest.js';
const RSC_CSS_VIRTUAL_PREFIX = '\0virtual:vite-rsc/css?';

// Hook filters: Rolldown skips every other module without calling JavaScript.
// They only narrow; the handlers keep their own checks.
const BRIDGED_IMPORT = [
  /^next\/(?:navigation|font\/google|font\/local)(?:\.js)?$/u,
  /^next-intl(?:\/navigation)?$/u,
  /^@tuturuuu\/start-bridge\/next\/navigation$/u,
  BINARY_MODULE,
];
const RSC_CSS_VIRTUAL = /^\0virtual:vite-rsc\/css\?/u;
const FONT_MODULE = /^\0tuturuuu-start-bridge-font:/u;
const RSC_MANIFEST_WRAPPER_MARKER = 'const __ttrWrapManifest =';
const CACHED_RESOURCES_START = /\bconst\s+element\s*=\s*/u;
const CACHED_RESOURCES_END =
  /\breturn\s+function\s+Resources\s*\(\s*\)\s*\{\s*return\s+element;\s*\};?/u;

function normalizeViteBasePath(base: string | undefined): string {
  const trimmed = (base ?? '').trim();
  let end = trimmed.length;
  while (end > 0 && trimmed.charCodeAt(end - 1) === 47) end--;
  return trimmed.slice(0, end);
}

/**
 * Runtime asset URL resolver matching `startBridgePreset`: client chunks read
 * `globalThis.__tuturuuuAppBase` at runtime while SSR/RSC manifest entries stay
 * static strings for per-request wrapping in `wrapRscAssetsManifestSource`.
 */
function createRuntimeRenderBuiltUrl(fallbackBase: string) {
  return (
    filename: string,
    { hostType, ssr }: { hostType: 'js' | 'css' | 'html'; ssr?: boolean }
  ): { runtime: string } | { relative: true } | undefined => {
    if (hostType === 'css') return { relative: true };
    if (hostType !== 'js' || ssr) return undefined;
    const global = 'globalThis.__tuturuuuAppBase';
    return {
      runtime: `((typeof ${global}==='function'?${global}():${global})??${JSON.stringify(fallbackBase)})+${JSON.stringify(`/${filename}`)}`,
    };
  };
}

const EXPORT_DEFAULT_PREFIX = /^export\s+default\s+/u;

/** Reads the emitted manifest; `undefined` when the file does not exist. */
function readManifestIfPresent(manifestPath: string): string | undefined {
  try {
    return readFileSync(manifestPath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT')
      return undefined;
    throw error;
  }
}

/**
 * Replaces the manifest through a same-directory temporary file and a rename,
 * so readers see either the whole old or the whole new manifest. The temporary
 * file is created exclusively and removed when the write or rename fails.
 */
export function replaceManifest(manifestPath: string, content: string) {
  const tempPath = `${manifestPath}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tempPath, content, { flag: 'wx' });
    renameSync(tempPath, manifestPath);
  } catch (error) {
    // An EEXIST collision means the path is not ours to remove.
    if ((error as NodeJS.ErrnoException | null)?.code !== 'EEXIST') {
      try {
        rmSync(tempPath, { force: true });
      } catch {
        // The write or rename failure below is the error worth reporting.
      }
    }
    throw error;
  }
}

/**
 * Returns the expression of `export default <expression>;` from already
 * trimmed module source, or `undefined` when the source has another shape.
 * Linear time: one anchored prefix match, then index arithmetic.
 */
function manifestDefaultExportBody(trimmed: string): string | undefined {
  const prefix = EXPORT_DEFAULT_PREFIX.exec(trimmed);
  if (!prefix) return undefined;
  let end = trimmed.length;
  if (trimmed.charCodeAt(end - 1) === 59) end--;
  const body = trimmed.slice(prefix[0].length, end).trimEnd();
  return body || undefined;
}

/**
 * Wraps `@vitejs/plugin-rsc`'s emitted `__vite_rsc_assets_manifest.js` so every
 * asset URL resolves against the current request's `globalThis.__tuturuuuAppBase`.
 * Getters on each `{ js, css }` dependency object ensure memoized client
 * references in a shared Worker isolate reflect each mount (`''`, `/<app>`,
 * `/lms/<app>`).
 */
export function wrapRscAssetsManifestSource(
  source: string,
  fallbackBase = ''
): string {
  if (source.includes(RSC_MANIFEST_WRAPPER_MARKER)) return source;
  const trimmed = source.trim();
  const body = manifestDefaultExportBody(trimmed);
  if (!body)
    throw new Error(
      `[start-bridge] Unexpected ${BUILD_ASSETS_MANIFEST_NAME} format`
    );
  const fallback = normalizeViteBasePath(fallbackBase);
  return [
    `const __ttrFallback = ${JSON.stringify(fallback)};`,
    'const __ttrBase = () => {',
    '  const g = globalThis.__tuturuuuAppBase;',
    "  const v = typeof g === 'function' ? g() : g;",
    "  const raw = typeof v === 'string' ? v : __ttrFallback;",
    '  let end = raw.length;',
    '  while (end > 0 && raw.charCodeAt(end - 1) === 47) end--;',
    '  return raw.slice(0, end);',
    '};',
    'const __ttrPrefix = (url, base) => {',
    "  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) return url;",
    "  const path = __ttrFallback && url.startsWith(__ttrFallback + '/') ? url.slice(__ttrFallback.length) : url;",
    '  if (!base) return path;',
    "  if (path === base || path.startsWith(base + '/')) return path;",
    '  return base + path;',
    '};',
    'const __ttrDeps = (deps) => {',
    '  if (!deps) return deps;',
    '  const js = deps.js ?? [];',
    '  const css = deps.css ?? [];',
    '  return {',
    '    get js() {',
    '      const base = __ttrBase();',
    '      return !base && !__ttrFallback ? js : js.map((url) => __ttrPrefix(url, base));',
    '    },',
    '    get css() {',
    '      const base = __ttrBase();',
    '      return !base && !__ttrFallback ? css : css.map((url) => __ttrPrefix(url, base));',
    '    },',
    '  };',
    '};',
    'const __ttrDepsMap = (map) => {',
    '  if (!map) return map;',
    '  const out = Object.create(null);',
    '  for (const key of Object.keys(map)) out[key] = __ttrDeps(map[key]);',
    '  return out;',
    '};',
    `${RSC_MANIFEST_WRAPPER_MARKER} (raw) => {`,
    '  const clientEntryDeps = __ttrDeps(raw.clientEntryDeps);',
    '  const clientReferenceDeps = __ttrDepsMap(raw.clientReferenceDeps);',
    '  const serverResources = __ttrDepsMap(raw.serverResources);',
    '  return {',
    '    ...raw,',
    '    get clientEntryUrl() {',
    '      const base = __ttrBase();',
    '      return !base && !__ttrFallback ? raw.clientEntryUrl : __ttrPrefix(raw.clientEntryUrl, base);',
    '    },',
    '    clientEntryDeps,',
    '    clientReferenceDeps,',
    '    serverResources,',
    '  };',
    '};',
    `export default __ttrWrapManifest(${body});`,
    '',
  ].join('\n');
}

/**
 * Rewrites `@vitejs/plugin-rsc`'s generated `virtual:vite-rsc/css?` module so
 * `Resources` reads `deps.css` on each render instead of freezing `<link>`
 * elements at module initialization before any request context exists.
 */
export function makeRscCssResourcesPerRequest(code: string): string {
  if (!code.includes('__vite_rsc_assets_manifest__.serverResources'))
    return code;
  if (!CACHED_RESOURCES_START.test(code) || !CACHED_RESOURCES_END.test(code)) {
    throw new Error(
      '[start-bridge] Could not make RSC CSS Resources per-request; inspect @vitejs/plugin-rsc generateResourcesCode'
    );
  }
  return code
    .replace(CACHED_RESOURCES_START, 'return function Resources() { return ')
    .replace(CACHED_RESOURCES_END, '};');
}

interface BuildAppBuilder {
  config: { base?: string };
  environments?: Record<
    string,
    { config?: { build?: { outDir?: string; write?: boolean } } } | undefined
  >;
}

interface TransformContext {
  environment?: { name: string; mode?: string };
}

export function startBridgeRscPlugin(
  options: StartBridgeRscPluginOptions = {}
) {
  const document = options.navigation === 'document';
  return {
    name: 'tuturuuu-start-bridge:rsc',
    enforce: 'pre' as const,
    config(userConfig: {
      base?: string;
      experimental?: { renderBuiltUrl?: unknown };
    }) {
      // One plugin-rsc instance per app: the action callback imports
      // `@vitejs/plugin-rsc/browser` from this package, whose peer-variant
      // install can differ from the app's. A second browser runtime
      // re-registers the global client-reference loader mid-hydration and
      // the Flight client then throws on async client references.
      const resolve = { dedupe: [...RSC_RUNTIME_DEDUPE] };
      if (userConfig.experimental?.renderBuiltUrl) return { resolve };
      return {
        resolve,
        experimental: {
          renderBuiltUrl: createRuntimeRenderBuiltUrl(
            normalizeViteBasePath(userConfig.base)
          ),
        },
      };
    },
    // plugin-rsc imports the rsc entry as `<name>.js` from SSR, while Void's
    // Cloudflare output names server entries `.mjs`; pin the rsc naming.
    configEnvironment(name: string) {
      if (name !== 'rsc') return null;
      const input = Object.fromEntries(
        Object.entries(options.rscEntries ?? {}).map(([entry, module]) => [
          entry,
          module instanceof URL ? fileURLToPath(module) : module,
        ])
      );
      // Void hands the Cloudflare Worker options only to `ssr`, yet the rsc
      // output runs in the same Worker: mirror them (@cloudflare/vite-plugin's
      // worker environment). Bundle every dependency (no bare imports at
      // runtime), resolve Worker export conditions, keep `cloudflare:*`
      // external, and use the neutral platform so no Node `createRequire`
      // runtime is emitted.
      return {
        resolve: {
          noExternal: true as const,
          conditions: WORKER_CONDITIONS,
          builtins: [...CLOUDFLARE_BUILTINS, NODE_BUILTIN],
        },
        build: {
          target: 'es2026',
          rollupOptions: {
            ...(Object.keys(input).length > 0 ? { input } : {}),
            platform: 'neutral' as const,
            plugins: [nodeBuiltinRequirePlugin()],
            output: { entryFileNames: '[name].js' },
          },
        },
      };
    },
    resolveId: {
      filter: { id: BRIDGED_IMPORT },
      handler(this: ResolveContext, source: string, importer?: string) {
        const rsc = this.environment?.name === 'rsc';
        if (rsc && importer && BINARY_MODULE.test(source)) {
          const clean = source.replace(/\?module$/u, '');
          if (clean.startsWith('.'))
            return {
              id: binaryReference(
                resolve(dirname(importer.split('?')[0] ?? importer), clean)
              ),
              external: true,
            };
          return (
            this.resolve?.(clean, importer, { skipSelf: true }) ??
            Promise.resolve(null)
          ).then((resolved) =>
            resolved
              ? {
                  id: binaryReference(resolved.id.split('?')[0] ?? ''),
                  external: true,
                }
              : null
          );
        }
        // Compiled packages also import `next/<module>.js`.
        const id = source.replace(/^(next\/[a-z-]+)\.js$/u, '$1');
        // RSC modules also import the shim by its package path; elsewhere that
        // path resolves through the package exports.
        if (id === 'next/navigation' || (rsc && id === BRIDGE_NAVIGATION))
          return own(
            rsc
              ? 'rsc/navigation.ts'
              : document
                ? 'next/navigation-document.tsx'
                : 'next/navigation.tsx'
          );
        if (id === 'next-intl')
          return own(rsc ? 'rsc/next-intl.tsx' : 'intl/use-intl.tsx');
        if (id === 'next-intl/navigation')
          return own(rsc ? 'rsc/intl-navigation.tsx' : 'intl/navigation.tsx');
        if (
          (id === 'next/font/google' || id === 'next/font/local') &&
          importer
        ) {
          const names = importedNames(
            readFileSync(importer.split('?')[0] ?? importer, 'utf8'),
            id
          );
          return `${FONT_PREFIX}${names.join(',')}`;
        }
        return null;
      },
    },
    renderChunk(
      this: RenderContext,
      code: string,
      chunk: { fileName: string }
    ) {
      if (this.environment?.name !== 'rsc' || !code.includes(BINARY_MARKER))
        return null;
      return code.replace(BINARY_REFERENCE, (_, file: string) => {
        const emitted = this.getFileName(
          this.emitFile({
            type: 'asset',
            name: basename(file),
            originalFileName: file,
            source: readFileSync(file),
          })
        );
        const path = relative(dirname(chunk.fileName), emitted);
        return path.startsWith('.') ? path : `./${path}`;
      });
    },
    transform: {
      filter: { id: RSC_CSS_VIRTUAL },
      handler(this: TransformContext, code: string, id: string) {
        if (
          this.environment?.name !== 'rsc' ||
          this.environment?.mode !== 'build' ||
          !id.startsWith(RSC_CSS_VIRTUAL_PREFIX)
        )
          return null;
        const rewritten = makeRscCssResourcesPerRequest(code);
        return rewritten === code ? null : { code: rewritten, map: null };
      },
    },
    buildApp: {
      order: 'post' as const,
      handler(builder: BuildAppBuilder) {
        const outDirs = new Set<string>();
        for (const name of ['ssr', 'rsc']) {
          const build = builder.environments?.[name]?.config?.build;
          if (build?.outDir && build.write !== false) outDirs.add(build.outDir);
        }
        for (const outDir of outDirs) {
          const manifestPath = join(outDir, BUILD_ASSETS_MANIFEST_NAME);
          const source = readManifestIfPresent(manifestPath);
          if (source === undefined) continue;
          replaceManifest(
            manifestPath,
            wrapRscAssetsManifestSource(source, builder.config.base)
          );
        }
      },
    },
    generateBundle(this: BundleContext) {
      const environment = this.environment?.name;
      if (!environment || !RSC_GUARDED_ENVIRONMENTS.has(environment)) return;
      const roots = rscRuntimeRoots(this.getModuleIds());
      if (roots.length > 1)
        this.error(
          `[start-bridge] The ${environment} bundle holds ${roots.length} @vitejs/plugin-rsc installs (${roots.join(', ')}); a second runtime breaks client and server references. Resolve plugin-rsc once from the app root.`
        );
    },
    load: {
      filter: { id: FONT_MODULE },
      handler(id: string) {
        if (!id.startsWith(FONT_PREFIX)) return null;
        return fontModule(
          id.slice(FONT_PREFIX.length).split(',').filter(Boolean)
        );
      },
    },
  };
}
