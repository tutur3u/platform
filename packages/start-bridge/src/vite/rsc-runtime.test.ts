import { describe, expect, it } from 'vitest';
import {
  RSC_RUNTIME_DEDUPE,
  rscRuntimeRoots,
  startBridgeRscPlugin,
} from './rsc';

describe('plugin-rsc runtime', () => {
  it('fails the client, ssr and rsc builds when two plugin-rsc installs are bundled', () => {
    const a =
      '/repo/node_modules/.bun/@vitejs+plugin-rsc@0.5.39+aaa/node_modules/@vitejs/plugin-rsc';
    const b =
      '/repo/node_modules/.bun/@vitejs+plugin-rsc@0.5.39+bbb/node_modules/@vitejs/plugin-rsc';
    const ids = [
      `${a}/dist/browser.js`,
      `${a}/dist/client.shared-x.js?v=1`,
      '/repo/apps/docs-app/src/router.tsx',
    ];
    expect(rscRuntimeRoots(ids)).toEqual([a]);
    expect(rscRuntimeRoots([...ids, `\0${b}/dist/browser.js`])).toEqual([a, b]);
    // Virtual and proxy ids name the same install, not another one.
    expect(
      rscRuntimeRoots([
        ...ids,
        `\0commonjs-proxy:${a}/dist/vendor/client.browser.js`,
        `\0virtual:rsc:${a}/dist/browser.js`,
        `file://${a}/dist/browser.js`,
      ])
    ).toEqual([a]);
    expect(
      rscRuntimeRoots([
        'C:\\repo\\node_modules\\@vitejs\\plugin-rsc\\dist\\browser.js',
      ])
    ).toEqual(['C:/repo/node_modules/@vitejs/plugin-rsc']);

    const plugin = startBridgeRscPlugin();
    const errors: string[] = [];
    const context = (name: string, moduleIds: string[]) => ({
      environment: { name },
      getModuleIds: () => moduleIds.values(),
      error: (message: string): never => {
        errors.push(message);
        throw new Error(message);
      },
    });
    plugin.generateBundle.call(context('client', ids));
    plugin.generateBundle.call(context('other', [...ids, `${b}/dist/rsc.js`]));
    expect(errors).toEqual([]);
    expect(() =>
      plugin.generateBundle.call(context('rsc', [...ids, `${b}/dist/rsc.js`]))
    ).toThrow(/rsc bundle holds 2/u);
    expect(() =>
      plugin.generateBundle.call(
        context('client', [...ids, `${b}/dist/browser.js`])
      )
    ).toThrow(/2 @vitejs\/plugin-rsc installs/u);
    expect(() =>
      plugin.generateBundle.call(context('ssr', [...ids, `${b}/dist/ssr.js`]))
    ).toThrow(/ssr bundle holds 2/u);
  });

  it('resolves plugin-rsc once from the app root so one browser runtime ships', () => {
    const plugin = startBridgeRscPlugin();
    expect(plugin.config({})?.resolve.dedupe).toEqual(['@vitejs/plugin-rsc']);
    expect(RSC_RUNTIME_DEDUPE).toEqual(['@vitejs/plugin-rsc']);
  });
});
