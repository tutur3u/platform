import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { startBridgePreset } from '@tuturuuu/start-bridge/vite';
import {
  startBridgeDevServerPlugin,
  startBridgeLocalWorkerPlugin,
} from '@tuturuuu/start-bridge/vite/dev-server';
import {
  startBridgeNodeBuiltinsPlugin,
  startBridgeRscPlugin,
} from '@tuturuuu/start-bridge/vite/rsc';
import react from '@vitejs/plugin-react';
import rsc from '@vitejs/plugin-rsc';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite-plus';
import { voidPlugin } from 'void';

const parleyRequire = createRequire(import.meta.url);

// Browser-only dependencies imported behind `dynamic(..., { ssr: false })` in
// `@tuturuuu/meet-core`. They never execute in SSR/RSC Worker isolates; stubbing
// them in the `ssr` environment keeps the emitted Worker well under Cloudflare's
// 64 MiB script limit while leaving the browser bundle untouched.
const SSR_BROWSER_ONLY_PATTERNS = [
  /^monaco-editor(?:\/|$)/u,
  /^@monaco-editor\/react(?:\/|$)/u,
  /^hyperformula(?:\/|$)/u,
  /^web-tree-sitter(?:\/|$)/u,
  /^shiki(?:\/|$)/u,
  /^@shikijs\/(?:langs|themes|engine-javascript|engine-oniguruma|core)(?:\/|$)/u,
  /^emojibase-data(?:\/|$)/u,
];
const SSR_STUB_ID = '\0parley-ssr-browser-only-stub.mjs';
const SSR_JSON_STUB_ID = '\0parley-ssr-json-stub.mjs';

const parleySsrBrowserOnlyStubs: Plugin = {
  name: 'parley-ssr-browser-only-stubs',
  enforce: 'pre',
  resolveId: {
    filter: { id: SSR_BROWSER_ONLY_PATTERNS },
    handler(source) {
      if (this.environment?.name !== 'ssr') return null;
      if (SSR_BROWSER_ONLY_PATTERNS.some((pattern) => pattern.test(source))) {
        return source.split('?')[0]?.endsWith('.json')
          ? SSR_JSON_STUB_ID
          : SSR_STUB_ID;
      }
      return null;
    },
  },
  load: {
    filter: { id: /^\0parley-ssr-/u },
    handler(id) {
      if (id === SSR_JSON_STUB_ID) return 'export default [];';
      if (id !== SSR_STUB_ID) return null;
      return [
        'const noop = () => null;',
        'export default noop;',
        'export const HyperFormula = { buildEmpty: () => ({}) };',
        'export const createHighlighter = async () => ({});',
        'export const createJavaScriptRegexEngine = () => ({});',
        'export const bundledLanguages = {};',
        'export const bundledLanguagesInfo = [];',
        'export const bundledThemes = {};',
        'export const loader = { config: () => {} };',
        'export const Editor = noop;',
        'export class Language {}',
        'export class Parser { static init = async () => {}; }',
      ].join('\n');
    },
  },
};

const bridge = startBridgePreset({
  appRoot: import.meta.url,
  app: 'parley',
  rsc: true,
  og: parleyRequire.resolve('@cloudflare/pages-plugin-vercel-og/api'),
  serverOnlySpecifiers: [
    '@tuturuuu/satellite/auth',
    '@tuturuuu/utils/api-proxy-guard',
    '@tuturuuu/supabase/next/server',
  ],
});

export default defineConfig(({ command, isPreview }) => ({
  base: bridge.base,
  experimental: bridge.experimental,
  define: {
    ...bridge.define,
    ...(command === 'build'
      ? { 'process.env.NODE_ENV': JSON.stringify('production') }
      : {}),
    'process.env.NEXT_PUBLIC_MEETING_APP': JSON.stringify('parley'),
    'process.env.VITE_PARLEY_NATIVE_PROFILE': JSON.stringify(
      process.env.VITE_PARLEY_NATIVE_PROFILE ?? 'staging'
    ),
  },
  plugins: [
    parleySsrBrowserOnlyStubs,
    startBridgeRscPlugin({
      rscEntries: {
        'bridge-api': new URL(
          './src/start-bridge/api-entry.ts',
          import.meta.url
        ),
        'bridge-pages': new URL(
          './src/start-bridge/page-modules.bridge.gen.ts',
          import.meta.url
        ),
      },
    }),
    startBridgeNodeBuiltinsPlugin(),
    startBridgeDevServerPlugin(),
    // Void cannot load rsc modules in `vp dev`; builds and previews use it.
    ...(command === 'serve' && !isPreview
      ? [
          startBridgeLocalWorkerPlugin({
            appDir: fileURLToPath(new URL('.', import.meta.url)),
          }),
        ]
      : [voidPlugin()]),
    tanstackStart(bridge.tanstackStart),
    rsc(),
    react(),
    tailwindcss(),
  ],
  environments: {
    client: { define: bridge.clientDefine(command) },
    ssr: {
      build: {
        rolldownOptions: {
          output: {
            sourcemapExcludeSources: true,
            strictExecutionOrder: true,
          },
        },
      },
    },
    rsc: {
      build: {
        rolldownOptions: {
          output: {
            sourcemapExcludeSources: true,
            strictExecutionOrder: true,
          },
        },
      },
    },
  },
  resolve: {
    tsconfigPaths: true,
    conditions: ['bun', 'module', 'browser', 'development|production'],
    alias: bridge.alias,
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.PORT ?? 7834),
    strictPort: true,
  },
}));
