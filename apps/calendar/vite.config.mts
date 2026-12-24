import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { startBridgePreset } from '@tuturuuu/start-bridge/vite';
import { awsSdkWorkerEntriesPlugin } from '@tuturuuu/start-bridge/vite/aws-worker-entries';
import { startBridgeNodeBuiltinsPlugin } from '@tuturuuu/start-bridge/vite/rsc';
import react from '@vitejs/plugin-react';
import { defineConfig, type UserConfig } from 'vite-plus';
import { voidPlugin } from 'void';
import { resolveCalendarDeploymentProfile } from './src/runtime/deployment-profile';
import { CALENDAR_FUNCTION_BASE } from './src/runtime/native-function-config';
import { devWorkspaceSourcePlugin } from './src/runtime/dev-workspace-source';
import { createCalendarNativePortResolver } from './src/runtime/native-port-resolver';

const local = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const nativePorts = createCalendarNativePortResolver(local);

/** Server-only modules a client import must fail on, in dev and builds. */
const CLIENT_DENIED_SPECIFIERS = [
  'server-only',
  'next/headers',
  '@tuturuuu/supabase/next/server',
];

const productionArtifact =
  process.env.CALENDAR_DEPLOYMENT_PROFILE === 'production';
if (process.env.TUTURUUU_BASE_PATH) {
  throw new Error('Calendar build base must be empty for request-time routing');
}
// Shadow keeps the registered subdomain in the bundle. The apex URL is the
// later `on` cutover, after both callback URIs are registered with providers.
const publicAppUrl = productionArtifact
  ? 'https://calendar.tuturuuu.com'
  : (process.env.NEXT_PUBLIC_CALENDAR_APP_URL ??
    process.env.NEXT_PUBLIC_APP_URL);

export const bridge = startBridgePreset(
  {
    basePath: '',
    appRoot: import.meta.url,
    app: 'calendar',
    serverFnBase: CALENDAR_FUNCTION_BASE,
    shims: [
      'next/headers',
      'next/cache',
      'next/server',
      'next/navigation',
      'next/link',
      'next/dynamic',
      'next/image',
      '@opennextjs/cloudflare',
    ],
  },
  {
    ...process.env,
    NEXT_PUBLIC_APP_URL: publicAppUrl,
    NEXT_PUBLIC_CALENDAR_APP_URL: publicAppUrl,
  }
);
// No default: build, dev and preview all fail unless the profile is explicit.
// Only the dev server accepts `development`; builds need production/staging.
const deploymentProfile = (command: 'build' | 'serve') =>
  JSON.stringify(
    resolveCalendarDeploymentProfile(
      process.env.CALENDAR_DEPLOYMENT_PROFILE,
      command
    )
  );

export default defineConfig(({ command }): UserConfig => ({
  base: bridge.base,
  experimental: bridge.experimental,
  plugins: [
    {
      name: 'calendar-owned-native-ports',
      enforce: 'pre',
      resolveId: {
        // Every source the resolver can replace ends in one of these.
        filter: { id: /(?:actions|\/log-drain)$/u },
        handler(source, importer) {
          return nativePorts.resolveId(source, importer, this.environment.name);
        },
      },
      buildStart() {
        // Client-only suppliers resolve before the final SSR bundle.
        if (this.environment.name === 'client') nativePorts.reset();
      },
      generateBundle() {
        if (
          this.environment.name === 'client' ||
          this.environment.name === 'ssr'
        )
          nativePorts.assertComplete(this.environment.name);
      },
    },
    devWorkspaceSourcePlugin(local('../../packages'), {
      clientDenied: CLIENT_DENIED_SPECIFIERS,
    }),
    startBridgeNodeBuiltinsPlugin(),
    awsSdkWorkerEntriesPlugin(),
    voidPlugin(),
    tanstackStart({
      start: bridge.tanstackStart.start,
      serverFns: bridge.tanstackStart.serverFns,
      router: {
        enableRouteGeneration: true,
        routesDirectory: 'routes',
        generatedRouteTree: 'routeTree.gen.ts',
        routeTreeFileHeader: [],
      },
      rsc: { enabled: false },
      importProtection: {
        behavior: 'error',
        client: { specifiers: CLIENT_DENIED_SPECIFIERS },
      },
    }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    tsconfigPaths: true,
    conditions: ['bun', 'module', 'browser', 'development|production'],
    alias: [
      {
        find: /^#calendar-handler$/u,
        replacement: local('./src/runtime/handler.ts'),
      },
      {
        find: /^@tuturuuu\/tasks-ui\/tu-do\/boards\/boardId\/task-board-page-model$/u,
        replacement: local(
          '../../packages/tasks-ui/src/tu-do/boards/boardId/task-board-page-model.ts'
        ),
      },
      {
        find: /^@calendar-workspace-actions$/u,
        replacement: local('./src/runtime/workspace-actions.ts'),
      },
      {
        find: /^@calendar-request-telemetry$/u,
        replacement: local('./src/runtime/request-telemetry.server.ts'),
      },

      ...bridge.alias,
      {
        find: /^next-intl\/server$/u,
        replacement: local('./src/runtime/intl-server.ts'),
      },
      {
        find: /^@opennextjs\/cloudflare$/u,
        replacement: local('./src/runtime/cloudflare-context.ts'),
      },
      {
        find: /^@tuturuuu\/satellite\/i18n$/u,
        replacement: local('./src/runtime/satellite-i18n.tsx'),
      },
      {
        find: /^@tuturuuu\/supabase\/next\/client$/u,
        replacement: local('../../packages/supabase/src/next/client.ts'),
      },
      {
        find: /^server-only$/u,
        replacement: '@tanstack/react-start/server-only',
      },
    ],
  },
  worker: {
    format: 'iife',
    rollupOptions: { output: { entryFileNames: 'serwist/sw.js' } },
  },
  define: {
    ...bridge.define,
    'process.env.CALENDAR_DEPLOYMENT_PROFILE': deploymentProfile(command),
    'process.env.NEXT_PUBLIC_SUPABASE_URL': JSON.stringify(
      process.env.NEXT_PUBLIC_SUPABASE_URL
    ),
    'process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY': JSON.stringify(
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
    ),
    'process.env.NEXT_PUBLIC_APP_URL': JSON.stringify(publicAppUrl),
    'process.env.NEXT_PUBLIC_CALENDAR_APP_URL': JSON.stringify(publicAppUrl),
    'process.env.NEXT_PUBLIC_WEB_APP_URL': JSON.stringify(
      process.env.NEXT_PUBLIC_WEB_APP_URL ?? 'https://tuturuuu.com'
    ),
  },
  environments: {
    client: {
      define: {
        ...bridge.clientDefine(command),
        'process.env.CALENDAR_DEPLOYMENT_PROFILE': deploymentProfile(command),
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: Number(process.env.PORT ?? 7806),
    strictPort: true,
  },
}));
