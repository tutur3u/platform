import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { startBridgePreset } from '@tuturuuu/start-bridge/vite';
import { startBridgeRscPlugin } from '@tuturuuu/start-bridge/vite/rsc';
import react from '@vitejs/plugin-react';
import rsc from '@vitejs/plugin-rsc';
import { defineConfig } from 'vite-plus';
import { voidPlugin } from 'void';
import {
  applyFinanceNativeProfileEnv,
  FINANCE_NATIVE_PROFILE_ENV,
  resolveFinanceNativeProfile,
} from './cloudflare/native-profile.ts';
import { financeBuildBasePath } from './src/start-bridge/finance-mounts.mjs';

export default defineConfig(({ command }) => {
  // Resolve the native profile before the preset reads NEXT_PUBLIC_* so the
  // browser bundle cannot carry another profile's public values.
  const profile =
    command === 'build'
      ? applyFinanceNativeProfileEnv(process.env)
      : resolveFinanceNativeProfile(process.env[FINANCE_NATIVE_PROFILE_ENV]);
  const bridge = startBridgePreset({
    appRoot: import.meta.url,
    app: 'finance',
    basePath: financeBuildBasePath(),
    rsc: true,
    serverOnlySpecifiers: [
      '@tuturuuu/satellite/auth',
      '@tuturuuu/utils/api-proxy-guard',
      '@tuturuuu/supabase/next/server',
    ],
  });
  return {
    base: bridge.base,
    define: {
      ...bridge.define,
      'process.env.NODE_ENV': JSON.stringify(
        command === 'build' ? 'production' : 'development'
      ),
      'import.meta.env.VITE_FINANCE_NATIVE_PROFILE': JSON.stringify(
        profile.name
      ),
      'import.meta.env.VITE_FINANCE_NATIVE_ROOT_HOST': JSON.stringify(
        profile.rootHost
      ),
    },
    plugins: [
      {
        name: 'finance-required-startup-bindings',
        apply: 'build',
        enforce: 'pre',
        transform: {
          // Only skips other files early; the exact match stays below.
          filter: { id: /\/cloudflare\/worker\.ts(?:\?|$)/u },
          handler(code, id) {
            if (
              id.split('?')[0] !==
              new URL('./cloudflare/worker.ts', import.meta.url).pathname
            )
              return;
            return {
              code: `import { env as nativeStartupEnv } from 'cloudflare:workers';
if (process.env.NODE_ENV !== 'production') throw new Error('Native Worker requires NODE_ENV=production');
for (const name of ['TUTURUUU_APP_COORDINATION_SECRET', 'SUPABASE_SECRET_KEY']) {
  const value = nativeStartupEnv[name];
  if (typeof value !== 'string' || !value.trim() || value.trim().startsWith('tuturuuu-local-development-')) {
    throw new Error('Missing or unsafe required secret: ' + name);
  }
}
for (const name of ['APP_COORDINATION_TOKEN_SECRET', 'SUPABASE_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY']) {
  if (nativeStartupEnv[name]?.trim().startsWith('tuturuuu-local-development-')) throw new Error('Development signing secret forbidden: ' + name);
}
${code}`,
              map: null,
            };
          },
        },
      },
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
      voidPlugin(),
      tanstackStart(bridge.tanstackStart),
      rsc(),
      react(),
      tailwindcss(),
    ],
    environments: {
      ssr: {
        build: {
          rolldownOptions: { output: { sourcemapExcludeSources: true } },
        },
      },
      rsc: {
        build: {
          rolldownOptions: { output: { sourcemapExcludeSources: true } },
        },
      },
      client: { define: bridge.clientDefine(command) },
    },
    resolve: { alias: bridge.alias },
  };
});
