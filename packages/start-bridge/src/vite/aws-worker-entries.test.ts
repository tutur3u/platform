import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AWS_WORKER_ENTRY_SOURCE_FILTER,
  awsSdkWorkerEntriesPlugin,
  resolveAwsSdkWorkerEntry,
} from './aws-worker-entries';

const worker = {
  mode: 'build',
  consumer: 'server',
  conditions: ['workerd', 'worker', 'module', 'browser'],
};
const sdk = '/repo/node_modules/@aws-sdk';

describe('AWS SDK Worker entries', () => {
  it.each([
    [
      './runtimeConfig',
      `${sdk}/client-ses/dist-es/SESClient.js`,
      `${sdk}/client-ses/dist-es/runtimeConfig.browser.js`,
    ],
    [
      './runtimeConfig',
      '/repo/node_modules/.bun/@aws-sdk+client-ses@3.1154.0/node_modules/@aws-sdk/client-ses/dist-es/SESClient.js',
      '/repo/node_modules/.bun/@aws-sdk+client-ses@3.1154.0/node_modules/@aws-sdk/client-ses/dist-es/runtimeConfig.browser.js',
    ],
    [
      './runtimeConfig.js',
      `${sdk}/client-s3/dist-es/S3Client.js`,
      `${sdk}/client-s3/dist-es/runtimeConfig.browser.js`,
    ],
    [
      './runtimeConfig',
      `${sdk}/nested-clients/dist-es/submodules/sso-oidc/SSOOIDCClient.js`,
      `${sdk}/nested-clients/dist-es/submodules/sso-oidc/runtimeConfig.browser.js`,
    ],
    [
      './xml-parser',
      `${sdk}/xml-builder/dist-es/index.js`,
      `${sdk}/xml-builder/dist-es/xml-parser.js`,
    ],
    [
      '../to-stream/toStream',
      `${sdk}/middleware-sdk-s3/dist-es/submodules/s3/middleware-throw-200-exceptions/throw-200-exceptions.js`,
      `${sdk}/middleware-sdk-s3/dist-es/submodules/s3/to-stream/toStream.browser.js`,
    ],
  ])('maps %s from %s', (source, importer, expected) => {
    expect(resolveAwsSdkWorkerEntry({ ...worker, source, importer })).toBe(
      resolve(expected)
    );
  });

  it.each([
    ['not a Worker condition set', { conditions: ['module', 'browser'] }],
    ['a dev serve', { mode: 'serve' }],
    ['a client build', { consumer: 'client' }],
  ])('leaves the import alone for %s', (_name, override) => {
    expect(
      resolveAwsSdkWorkerEntry({
        ...worker,
        ...override,
        source: './runtimeConfig',
        importer: `${sdk}/client-ses/dist-es/SESClient.js`,
      })
    ).toBeUndefined();
  });

  it.each([
    ['./runtimeConfig', '/repo/src/some-app/runtimeConfig-user.js'],
    ['./runtimeConfig', '/repo/src/@aws-sdk/client-ses/dist-es/SESClient.js'],
    ['./xml-parser', '/repo/src/@aws-sdk/xml-builder/dist-es/index.js'],
    [
      '../to-stream/toStream',
      '/repo/src/@aws-sdk/middleware-sdk-s3/dist-es/submodules/s3/middleware-throw-200-exceptions/throw-200-exceptions.js',
    ],
    [
      './runtimeConfig',
      'node_modules/@aws-sdk/client-ses/dist-es/SESClient.js',
    ],
    ['./runtimeConfig', `${sdk}/client-ses/dist-cjs/index.js`],
    ['./runtimeConfig', `/repo/node_modules/other/client-ses/dist-es/A.js`],
    ['./xml-parser', `${sdk}/core/dist-es/index.js`],
    ['./other', `${sdk}/client-ses/dist-es/SESClient.js`],
  ])('does not touch %s imported by %s', (source, importer) => {
    expect(
      resolveAwsSdkWorkerEntry({ ...worker, source, importer })
    ).toBeUndefined();
  });

  it('ignores an import without an importer', () => {
    expect(
      resolveAwsSdkWorkerEntry({
        ...worker,
        source: './runtimeConfig',
        importer: undefined,
      })
    ).toBeUndefined();
  });

  it('exposes a pre-ordered build plugin filtered to the mapped specifiers', () => {
    const plugin = awsSdkWorkerEntriesPlugin();
    expect(plugin.apply).toBe('build');
    expect(plugin.resolveId.order).toBe('pre');
    for (const source of [
      './runtimeConfig',
      './runtimeConfig.js',
      './xml-parser',
      '../to-stream/toStream',
      '../to-stream/toStream.js',
    ])
      expect(AWS_WORKER_ENTRY_SOURCE_FILTER.test(source)).toBe(true);
    for (const source of ['./runtimeConfig.browser', './index', 'fs'])
      expect(AWS_WORKER_ENTRY_SOURCE_FILTER.test(source)).toBe(false);
  });

  it('reads the build environment when the plugin resolves', () => {
    const plugin = awsSdkWorkerEntriesPlugin();
    const context = {
      environment: {
        mode: 'build',
        config: {
          consumer: 'server',
          resolve: { conditions: worker.conditions },
        },
      },
    };
    expect(
      plugin.resolveId.handler.call(
        context as never,
        './runtimeConfig',
        `${sdk}/client-ses/dist-es/SESClient.js`
      )
    ).toBe(resolve(`${sdk}/client-ses/dist-es/runtimeConfig.browser.js`));
  });
});
