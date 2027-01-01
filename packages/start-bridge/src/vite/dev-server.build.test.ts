import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createBuilder } from 'vite';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { AppMountConfig, ResolvedMount } from '../core/mounts';
import { startBridgeDevServerPlugin } from './dev-server';

const CONSTANT = '__START_BRIDGE_DEV_SERVER__';
const core = (file: string) =>
  fileURLToPath(new URL(`../core/${file}`, import.meta.url));

// A Worker bundle of the real host resolution, as an app build emits it.
const root = mkdtempSync(join(tmpdir(), 'start-bridge-dev-server-'));
writeFileSync(
  join(root, 'entry.js'),
  `export { resolveAppBase } from ${JSON.stringify(core('mounts.ts'))};\n`
);

interface WrongSettings {
  define?: Record<string, string>;
  environmentDefine?: Record<string, string>;
  mode?: string;
}

async function buildWorker(outDir: string, settings: WrongSettings = {}) {
  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    mode: settings.mode,
    define: settings.define,
    plugins: [startBridgeDevServerPlugin()],
    resolve: {
      alias: {
        '@tuturuuu/start-bridge/base-path': core('base-path.ts'),
        '@tuturuuu/start-bridge/dev-server': core('dev-server.ts'),
      },
    },
    environments: {
      ssr: {
        define: settings.environmentDefine,
        resolve: { noExternal: true },
        build: {
          ssr: join(root, 'entry.js'),
          outDir: join(root, outDir),
          rollupOptions: { output: { entryFileNames: 'worker.mjs' } },
        },
      },
    },
  });
  const ssr = builder.environments.ssr;
  if (!ssr) throw new Error('missing ssr environment');
  await builder.build(ssr);
  return (await import(
    /* @vite-ignore */ pathToFileURL(join(root, outDir, 'worker.mjs')).href
  )) as {
    resolveAppBase(url: URL, config: AppMountConfig): ResolvedMount | null;
  };
}

const config: AppMountConfig = {
  app: 'meet',
  rootHosts: ['meet.tuturuuu.com'],
  unknownHost: 'reject',
};

describe('a built Worker', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it.each<[string, WrongSettings]>([
    ['development-mode', { mode: 'development' }],
    ['shared-define', { define: { [CONSTANT]: 'true' } }],
  ])(
    'refuses loopback addresses with a wrong %s setting',
    async (name, settings) => {
      vi.stubEnv('NODE_ENV', 'development');
      const { resolveAppBase } = await buildWorker(name, settings);
      // Neither the environment nor a runtime global can turn it on.
      vi.stubEnv(CONSTANT, 'true');
      vi.stubGlobal(CONSTANT, true);
      for (const url of [
        'http://localhost:7825/',
        'http://127.0.0.1:7825/',
        'http://[::1]:7825/',
        'http://meet.tuturuuu.localhost:1355/',
      ])
        expect(resolveAppBase(new URL(url), config), url).toBeNull();
      expect(
        resolveAppBase(new URL('https://meet.tuturuuu.com/'), config)
      ).toEqual({ mode: 'root', basePath: '' });
    },
    60_000
  );

  it('does not build when one environment sets the constant', async () => {
    await expect(
      buildWorker('environment-define', {
        environmentDefine: { [CONSTANT]: 'true' },
      })
    ).rejects.toThrow('A build must not set');
  }, 60_000);
});
