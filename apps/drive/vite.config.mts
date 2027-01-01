// Shared bridge preset with a build-time staging identity fence.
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
import { defineConfig } from 'vite-plus';
import { voidPlugin } from 'void';
import productionVars from './cloudflare/production-profile.json';
import { stagingVars } from './src/start-candidate/staging-policy';

const production = process.env.VITE_DRIVE_NATIVE_PROFILE === 'production';
const profileVars = production ? productionVars : stagingVars;

/** Builds and previews pin the profile's variables and refuse other values. */
function profileEnvironment() {
  for (const [name, expected] of Object.entries(profileVars)) {
    if (process.env[name] && process.env[name] !== expected) {
      throw new Error(`Drive profile refuses mismatched ${name}`);
    }
  }
  return { ...process.env, ...profileVars };
}

export default defineConfig(({ command, isPreview }) => {
  const bridge = startBridgePreset(
    {
      appRoot: import.meta.url,
      app: 'drive',
      rsc: true,
      serverOnlySpecifiers: [
        '@tuturuuu/satellite/auth',
        '@tuturuuu/utils/api-proxy-guard',
        '@tuturuuu/supabase/next/server',
      ],
    },
    // The local dev server keeps the developer's own environment.
    command === 'serve' && !isPreview ? process.env : profileEnvironment()
  );
  return {
    base: bridge.base,
    experimental: bridge.experimental,
    define: {
      ...bridge.define,
      ...(command === 'build'
        ? { 'process.env.NODE_ENV': JSON.stringify('production') }
        : {}),
      'process.env.VITE_DRIVE_NATIVE_PROFILE': JSON.stringify(
        process.env.VITE_DRIVE_NATIVE_PROFILE ?? 'staging'
      ),
    },
    plugins: [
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
      // SSR bundles CommonJS too (postcss via sanitize-html requires 'path'):
      // the same Node built-in conversion the rsc environment always gets.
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
    },
    resolve: { alias: bridge.alias },
  };
});
