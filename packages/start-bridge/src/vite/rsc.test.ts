import {
  closeSync,
  fstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  fontModule,
  importedNames,
  makeRscCssResourcesPerRequest,
  replaceManifest,
  startBridgeNodeBuiltinsPlugin,
  startBridgeRscPlugin,
  wrapRscAssetsManifestSource,
} from './rsc';

/** Reads inode and content through one descriptor so no path is checked then used. */
function inspectFile(path: string) {
  const fd = openSync(path, 'r');
  try {
    return { inode: fstatSync(fd).ino, content: readFileSync(fd, 'utf8') };
  } finally {
    closeSync(fd);
  }
}

describe('RSC plugin', () => {
  it('reads imported font names, including default and aliases', () => {
    const source = [
      "import { Noto_Sans, Inter as Body, type NextFont } from 'next/font/google';",
      "import localFont from 'next/font/local';",
    ].join('\n');
    expect(importedNames(source, 'next/font/google')).toEqual([
      'Inter',
      'NextFont',
      'Noto_Sans',
    ]);
    expect(importedNames(source, 'next/font/local')).toEqual(['default']);
    expect(fontModule(['Noto_Sans', 'default'])).toContain(
      'export const Noto_Sans = font("Noto Sans");'
    );
  });

  it('reads type imports and tab-separated aliases', () => {
    const source =
      "import { type Body, Inter\tas\tFont } from 'next/font/google';";
    expect(importedNames(source, 'next/font/google')).toEqual([
      'Body',
      'Inter',
    ]);
  });

  it('resolves navigation and intl per environment', () => {
    const plugin = startBridgeRscPlugin();
    const resolve = (name: string, id: string) =>
      plugin.resolveId.handler.call({ environment: { name } }, id);
    expect(resolve('rsc', 'next/navigation')).toMatch(/rsc\/navigation\.ts$/u);
    expect(resolve('ssr', 'next/navigation')).toMatch(
      /next\/navigation\.tsx$/u
    );
    expect(resolve('rsc', 'next/navigation.js')).toMatch(
      /rsc\/navigation\.ts$/u
    );
    expect(resolve('rsc', '@tuturuuu/start-bridge/next/navigation')).toMatch(
      /rsc\/navigation\.ts$/u
    );
    // Outside rsc the package path resolves through the package exports.
    expect(resolve('ssr', '@tuturuuu/start-bridge/next/navigation')).toBeNull();
    expect(resolve('rsc', 'next-intl')).toMatch(/rsc\/next-intl\.tsx$/u);
    expect(resolve('client', 'next-intl')).toMatch(/intl\/use-intl\.tsx$/u);
    expect(resolve('rsc', 'next-intl/navigation')).toMatch(
      /rsc\/intl-navigation\.tsx$/u
    );
    expect(resolve('ssr', 'next-intl/navigation')).toMatch(
      /intl\/navigation\.tsx$/u
    );
    expect(resolve('client', 'react')).toBeNull();
    const document = startBridgeRscPlugin({ navigation: 'document' });
    expect(
      document.resolveId.handler.call(
        { environment: { name: 'client' } },
        'next/navigation'
      )
    ).toMatch(/navigation-document\.tsx$/u);
    // Document navigation keeps the full shim for the package path.
    expect(
      document.resolveId.handler.call(
        { environment: { name: 'client' } },
        '@tuturuuu/start-bridge/next/navigation'
      )
    ).toBeNull();
  });

  it('pins the rsc entry name plugin-rsc imports from SSR', () => {
    const plugin = startBridgeRscPlugin();
    expect(plugin.configEnvironment('rsc')).toEqual({
      resolve: expect.objectContaining({
        noExternal: true,
        conditions: expect.arrayContaining(['workerd', 'worker']),
        builtins: expect.arrayContaining(['cloudflare:workers']),
      }),
      build: {
        target: 'es2026',
        rollupOptions: expect.objectContaining({
          platform: 'neutral',
          output: { entryFileNames: '[name].js' },
        }),
      },
    });
    expect(plugin.configEnvironment('ssr')).toBeNull();
  });

  it('adds route-handler entries to the rsc environment only', () => {
    const plugin = startBridgeRscPlugin({
      rscEntries: {
        'bridge-api': new URL('file:///app/src/start-bridge/api.ts'),
      },
    });
    expect(plugin.configEnvironment('rsc')).toEqual({
      resolve: expect.objectContaining({ noExternal: true }),
      build: {
        target: 'es2026',
        rollupOptions: expect.objectContaining({
          input: { 'bridge-api': '/app/src/start-bridge/api.ts' },
          platform: 'neutral',
          output: { entryFileNames: '[name].js' },
        }),
      },
    });
    expect(plugin.configEnvironment('ssr')).toBeNull();
  });
  it('turns CommonJS requires of Node built-ins into ESM imports in rsc', () => {
    const config = startBridgeRscPlugin().configEnvironment('rsc') as {
      resolve: { builtins: (string | RegExp)[] };
      build: { rollupOptions: { plugins: unknown[] } };
    };
    const builtin = config.resolve.builtins.find(
      (entry): entry is RegExp => entry instanceof RegExp
    );
    for (const name of ['child_process', 'node:child_process', 'tty'])
      expect(builtin?.test(name), name).toBe(true);
    expect(builtin?.test('react')).toBe(false);
    expect(config.build.rollupOptions.plugins).toHaveLength(1);
  });

  it('applies the built-in require conversion to opted-in environments only', () => {
    const rscPlugins = (
      startBridgeRscPlugin().configEnvironment('rsc') as {
        build: { rollupOptions: { plugins: { name: string }[] } };
      }
    ).build.rollupOptions.plugins;
    const plugin = startBridgeNodeBuiltinsPlugin();
    const ssr = plugin.configEnvironment('ssr') as {
      build: { rollupOptions: { plugins: { name: string }[] } };
    };
    expect(ssr).toEqual({
      build: { rollupOptions: { plugins: [expect.any(Object)] } },
    });
    expect(ssr.build.rollupOptions.plugins[0]?.name).toBe(rscPlugins[0]?.name);
    expect(plugin.configEnvironment('client')).toBeNull();
    expect(plugin.configEnvironment('rsc')).toBeNull();
    const custom = startBridgeNodeBuiltinsPlugin({ environments: ['worker'] });
    expect(custom.configEnvironment('worker')).not.toBeNull();
    expect(custom.configEnvironment('ssr')).toBeNull();
  });

  it('loads wasm and binary data as Wrangler modules in rsc (next/og)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-binary-'));
    try {
      const font = join(dir, 'noto.ttf.bin');
      writeFileSync(font, new Uint8Array([0, 159, 255]));
      const plugin = startBridgeRscPlugin();
      const importer = join(dir, 'index.js');
      const resolved = plugin.resolveId.handler.call(
        { environment: { name: 'rsc' } },
        './noto.ttf.bin',
        importer
      ) as { id: string; external: boolean };
      expect(resolved.external).toBe(true);
      expect(
        plugin.resolveId.handler.call(
          { environment: { name: 'client' } },
          './noto.ttf.bin',
          importer
        )
      ).toBeNull();
      const emitted: { name: string; source: Uint8Array }[] = [];
      const code = plugin.renderChunk.call(
        {
          environment: { name: 'rsc' },
          emitFile: (file) => {
            emitted.push(file);
            return 'ref';
          },
          getFileName: () => 'assets/noto.ttf-abc.bin',
        },
        `import font from "${resolved.id}";`,
        { fileName: 'assets/og-route.js' }
      );
      expect(code).toBe('import font from "./noto.ttf-abc.bin";');
      expect([...(emitted[0]?.source ?? [])]).toEqual([0, 159, 255]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('wraps __vite_rsc_assets_manifest for per-request app base across mounts', () => {
    const raw = `export default ${JSON.stringify(
      {
        clientEntryUrl: '/assets/index-abc.js',
        clientEntryDeps: {
          js: ['/assets/index-abc.js', '/assets/shared-123.js'],
          css: ['/assets/root-123.css'],
        },
        clientReferenceDeps: {
          ref1: {
            js: ['/assets/chunk-1.js', 'https://cdn.example.com/ext.js'],
            css: ['/assets/layout-1.css', '//cdn.example.com/ext.css'],
          },
          ref2: {
            js: ['/finance/assets/already.js'],
            css: [],
          },
        },
        serverResources: {
          'src/app/[locale]/layout.tsx': {
            js: [],
            css: ['/assets/layout-1.css'],
          },
        },
        cssLinkPrecedence: true,
      },
      null,
      2
    )}`;

    const wrapped = wrapRscAssetsManifestSource(raw);
    expect(wrapRscAssetsManifestSource(wrapped)).toBe(wrapped);

    const evaluateManifest = new Function(
      wrapped.replace(/^export default /mu, 'return ')
    ) as () => {
      clientEntryUrl: string;
      clientEntryDeps: { js: string[]; css: string[] };
      clientReferenceDeps: Record<string, { js: string[]; css: string[] }>;
      serverResources: Record<string, { js: string[]; css: string[] }>;
      cssLinkPrecedence: boolean;
    };
    const manifest = evaluateManifest();
    const saved = (globalThis as Record<string, unknown>).__tuturuuuAppBase;
    try {
      // Capture deps reference during a root request (as plugin-rsc's memoized
      // wrapResourceProxy does) and confirm later mounts read their own base.
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = () => '';
      const cachedRef1 = manifest.clientReferenceDeps.ref1;
      expect(manifest.clientEntryUrl).toBe('/assets/index-abc.js');
      expect(manifest.clientEntryDeps.js).toEqual([
        '/assets/index-abc.js',
        '/assets/shared-123.js',
      ]);
      expect(cachedRef1?.js).toEqual([
        '/assets/chunk-1.js',
        'https://cdn.example.com/ext.js',
      ]);
      expect(cachedRef1?.css).toEqual([
        '/assets/layout-1.css',
        '//cdn.example.com/ext.css',
      ]);
      expect(
        manifest.serverResources['src/app/[locale]/layout.tsx']?.css
      ).toEqual(['/assets/layout-1.css']);
      expect(manifest.cssLinkPrecedence).toBe(true);

      (globalThis as Record<string, unknown>).__tuturuuuAppBase = () =>
        '/finance';
      expect(manifest.clientEntryUrl).toBe('/finance/assets/index-abc.js');
      expect(manifest.clientEntryDeps.js).toEqual([
        '/finance/assets/index-abc.js',
        '/finance/assets/shared-123.js',
      ]);
      expect(manifest.clientEntryDeps.css).toEqual([
        '/finance/assets/root-123.css',
      ]);
      expect(cachedRef1?.js).toEqual([
        '/finance/assets/chunk-1.js',
        'https://cdn.example.com/ext.js',
      ]);
      expect(cachedRef1?.css).toEqual([
        '/finance/assets/layout-1.css',
        '//cdn.example.com/ext.css',
      ]);
      expect(manifest.clientReferenceDeps.ref2?.js).toEqual([
        '/finance/assets/already.js',
      ]);
      expect(
        manifest.serverResources['src/app/[locale]/layout.tsx']?.css
      ).toEqual(['/finance/assets/layout-1.css']);

      (globalThis as Record<string, unknown>).__tuturuuuAppBase = () =>
        '/lms/learn/';
      expect(manifest.clientEntryUrl).toBe('/lms/learn/assets/index-abc.js');
      expect(cachedRef1?.js).toEqual([
        '/lms/learn/assets/chunk-1.js',
        'https://cdn.example.com/ext.js',
      ]);
      expect(
        manifest.serverResources['src/app/[locale]/layout.tsx']?.css
      ).toEqual(['/lms/learn/assets/layout-1.css']);
    } finally {
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = saved;
    }
  });

  it('re-bases manifests built with a non-root fallback base', () => {
    const raw = `export default ${JSON.stringify({
      clientEntryUrl: '/finance/assets/index-abc.js',
      clientEntryDeps: { js: ['/finance/assets/index-abc.js'], css: [] },
      clientReferenceDeps: {},
      serverResources: {},
    })}`;
    const wrapped = wrapRscAssetsManifestSource(raw, '/finance/');
    const manifest = new Function(
      wrapped.replace(/^export default /mu, 'return ')
    )() as { clientEntryUrl: string };
    const saved = (globalThis as Record<string, unknown>).__tuturuuuAppBase;
    try {
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = undefined;
      expect(manifest.clientEntryUrl).toBe('/finance/assets/index-abc.js');
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = () => '';
      expect(manifest.clientEntryUrl).toBe('/assets/index-abc.js');
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = () =>
        '/lms/finance';
      expect(manifest.clientEntryUrl).toBe('/lms/finance/assets/index-abc.js');
    } finally {
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = saved;
    }
  });

  it('makes plugin-rsc virtual CSS Resources evaluate deps per render', () => {
    const generated = `
import __vite_rsc_assets_manifest__ from "virtual:vite-rsc/assets-manifest";

import __vite_rsc_react__ from "react";

const RemoveDuplicateServerCss = undefined;

export const Resources = ((React, deps, RemoveDuplicateServerCss, precedence) => {
  const element = React.createElement(React.Fragment, null, [...deps.css.map((href) => React.createElement("link", {
    key: "css:" + href,
    rel: "stylesheet",
    crossOrigin: "anonymous",
    ...precedence ? { precedence } : {},
    href,
    "data-rsc-css-href": href
  })), RemoveDuplicateServerCss && React.createElement(RemoveDuplicateServerCss, { key: "remove-duplicate-css" })]);
  return function Resources() {
    return element;
  };
})(
  __vite_rsc_react__,
  __vite_rsc_assets_manifest__.serverResources["src/app/[locale]/layout.tsx"],
  RemoveDuplicateServerCss,
  "vite-rsc/importer-resources",
);
`;
    const rewritten = makeRscCssResourcesPerRequest(generated);
    let activeBase = '';
    const manifest = {
      serverResources: {
        'src/app/[locale]/layout.tsx': {
          get css() {
            return [`${activeBase}/assets/layout-1.css`];
          },
        },
      },
    };
    const fakeReact = {
      Fragment: 'Fragment',
      createElement: (
        type: unknown,
        props: Record<string, unknown> | null,
        ...children: unknown[]
      ) => ({ type, props, children }),
    };
    const body = rewritten
      .replace(/^import .*$/gmu, '')
      .replace('export const Resources =', 'return');
    const Resources = new Function(
      '__vite_rsc_react__',
      '__vite_rsc_assets_manifest__',
      body
    )(fakeReact, manifest) as () => {
      children: [{ props: { href: string; 'data-rsc-css-href': string } }[]];
    };

    expect(Resources().children[0]?.[0]?.props.href).toBe(
      '/assets/layout-1.css'
    );
    activeBase = '/learn';
    expect(Resources().children[0]?.[0]?.props.href).toBe(
      '/learn/assets/layout-1.css'
    );
    expect(Resources().children[0]?.[0]?.props['data-rsc-css-href']).toBe(
      '/learn/assets/layout-1.css'
    );
    activeBase = '/lms/learn';
    expect(Resources().children[0]?.[0]?.props.href).toBe(
      '/lms/learn/assets/layout-1.css'
    );

    expect(() =>
      makeRscCssResourcesPerRequest(
        '__vite_rsc_assets_manifest__.serverResources["x"]; export const Resources = () => null;'
      )
    ).toThrow(/RSC CSS Resources/u);

    const plugin = startBridgeRscPlugin();
    const cssId = '\0virtual:vite-rsc/css?type=rsc&id=src/app/layout.tsx';
    expect(
      plugin.transform.handler.call(
        { environment: { name: 'rsc', mode: 'build' } },
        generated,
        cssId
      )
    ).toEqual({ code: rewritten, map: null });
    expect(
      plugin.transform.handler.call(
        { environment: { name: 'rsc', mode: 'dev' } },
        generated,
        cssId
      )
    ).toBeNull();
    expect(
      plugin.transform.handler.call(
        { environment: { name: 'ssr', mode: 'build' } },
        generated,
        cssId
      )
    ).toBeNull();
    expect(
      plugin.transform.handler.call(
        { environment: { name: 'rsc', mode: 'build' } },
        generated,
        '/src/app/layout.tsx'
      )
    ).toBeNull();
  });

  it('supplies runtime renderBuiltUrl for client chunks when omitted and rewrites emitted manifests in buildApp', () => {
    const plugin = startBridgeRscPlugin();
    const provided = plugin.config({});
    expect(provided?.experimental?.renderBuiltUrl).toBeTypeOf('function');
    const render = provided!.experimental!.renderBuiltUrl;
    expect(render('assets/a.png', { hostType: 'css' })).toEqual({
      relative: true,
    });
    expect(
      render('assets/a.js', { hostType: 'js', ssr: true })
    ).toBeUndefined();
    const runtime = render('assets/a.js', { hostType: 'js' }) as {
      runtime: string;
    };
    const saved = (globalThis as Record<string, unknown>).__tuturuuuAppBase;
    try {
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = '/finance';
      expect(new Function(`return ${runtime.runtime}`)()).toBe(
        '/finance/assets/a.js'
      );
    } finally {
      (globalThis as Record<string, unknown>).__tuturuuuAppBase = saved;
    }
    expect(
      plugin.config({ experimental: { renderBuiltUrl: () => undefined } })
    ).toEqual({ resolve: { dedupe: ['@vitejs/plugin-rsc'] } });

    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-rsc-manifest-'));
    try {
      const ssrDir = join(dir, 'ssr');
      const rscDir = join(dir, 'rsc');
      mkdirSync(ssrDir, { recursive: true });
      mkdirSync(rscDir, { recursive: true });
      const raw =
        'export default {"clientEntryUrl":"/assets/index.js","clientReferenceDeps":{},"serverResources":{}}';
      writeFileSync(join(ssrDir, '__vite_rsc_assets_manifest.js'), raw);
      writeFileSync(join(rscDir, '__vite_rsc_assets_manifest.js'), raw);
      expect(plugin.buildApp.order).toBe('post');
      plugin.buildApp.handler({
        config: { base: '/' },
        environments: {
          ssr: { config: { build: { outDir: ssrDir } } },
          rsc: { config: { build: { outDir: rscDir } } },
        },
      });
      for (const outDir of [ssrDir, rscDir]) {
        const content = readFileSync(
          join(outDir, '__vite_rsc_assets_manifest.js'),
          'utf8'
        );
        expect(content).toContain('__ttrWrapManifest');
        expect(content).toContain('globalThis.__tuturuuuAppBase');
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('skips an absent emitted manifest and surfaces other read failures in buildApp', () => {
    const plugin = startBridgeRscPlugin();
    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-rsc-absent-'));
    try {
      const absentDir = join(dir, 'ssr');
      const unreadableDir = join(dir, 'rsc');
      mkdirSync(absentDir, { recursive: true });
      mkdirSync(join(unreadableDir, '__vite_rsc_assets_manifest.js'), {
        recursive: true,
      });
      const builder = (outDir: string) => ({
        config: { base: '/' },
        environments: { ssr: { config: { build: { outDir } } } },
      });
      expect(() => plugin.buildApp.handler(builder(absentDir))).not.toThrow();
      expect(() =>
        readFileSync(join(absentDir, '__vite_rsc_assets_manifest.js'))
      ).toThrow(/ENOENT/);
      expect(() => plugin.buildApp.handler(builder(unreadableDir))).toThrow(
        /EISDIR/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('replaces the emitted manifest by rename and leaves no temporary file', () => {
    const plugin = startBridgeRscPlugin();
    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-rsc-rename-'));
    try {
      const manifest = join(dir, '__vite_rsc_assets_manifest.js');
      writeFileSync(
        manifest,
        'export default {"clientEntryUrl":"/assets/index.js"}'
      );
      const before = inspectFile(manifest);
      plugin.buildApp.handler({
        config: { base: '/' },
        environments: { ssr: { config: { build: { outDir: dir } } } },
      });
      const after = inspectFile(manifest);
      expect(after.inode).not.toBe(before.inode);
      expect(after.content).toContain('__ttrWrapManifest');
      expect(readdirSync(dir)).toEqual(['__vite_rsc_assets_manifest.js']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('leaves a malformed emitted manifest untouched and raises', () => {
    const plugin = startBridgeRscPlugin();
    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-rsc-malformed-'));
    try {
      const malformed = 'module.exports = {};';
      writeFileSync(join(dir, '__vite_rsc_assets_manifest.js'), malformed);
      expect(() =>
        plugin.buildApp.handler({
          config: { base: '/' },
          environments: { ssr: { config: { build: { outDir: dir } } } },
        })
      ).toThrow(/Unexpected/);
      expect(readdirSync(dir)).toEqual(['__vite_rsc_assets_manifest.js']);
      expect(
        readFileSync(join(dir, '__vite_rsc_assets_manifest.js'), 'utf8')
      ).toBe(malformed);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('removes its temporary file and reports the original error when the rename fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'start-bridge-rsc-replace-fail-'));
    try {
      const destination = join(dir, '__vite_rsc_assets_manifest.js');
      mkdirSync(destination);
      writeFileSync(join(destination, 'keep.txt'), 'keep');
      let thrown: NodeJS.ErrnoException | undefined;
      try {
        replaceManifest(destination, 'export default {};');
      } catch (error) {
        thrown = error as NodeJS.ErrnoException;
      }
      expect(thrown).toBeDefined();
      expect(['EISDIR', 'ENOTEMPTY', 'EEXIST']).toContain(thrown?.code);
      expect(readdirSync(dir)).toEqual(['__vite_rsc_assets_manifest.js']);
      expect(readdirSync(destination)).toEqual(['keep.txt']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses the manifest default export in linear time and accepts each emitted shape', () => {
    const expression = '{"clientEntryUrl":"/assets/index.js"}';
    for (const source of [
      `export default ${expression};`,
      `export default ${expression}`,
      `\n  export   default\t${expression} ;  \n`,
    ]) {
      expect(wrapRscAssetsManifestSource(source)).toContain(
        `export default __ttrWrapManifest(${expression});`
      );
    }
    for (const source of [
      'module.exports = {};',
      'export default',
      'export default ;',
      'export const manifest = {};',
    ]) {
      expect(() => wrapRscAssetsManifestSource(source)).toThrow(
        /Unexpected __vite_rsc_assets_manifest/
      );
    }
    const adversarial = `export default {"a":"x"${' '.repeat(60_000)}, "b":"y"}`;
    const started = performance.now();
    const wrapped = wrapRscAssetsManifestSource(adversarial);
    expect(performance.now() - started).toBeLessThan(250);
    expect(wrapped).toContain('__ttrWrapManifest({"a":"x"');
    expect(wrapped).toContain(', "b":"y"});');
    const emptyBody = `export default${' '.repeat(60_000)};`;
    const emptyStarted = performance.now();
    expect(() => wrapRscAssetsManifestSource(emptyBody)).toThrow(
      /Unexpected __vite_rsc_assets_manifest/
    );
    expect(performance.now() - emptyStarted).toBeLessThan(250);
  });
});
