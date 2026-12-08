import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';

/**
 * AWS SDK v3 clients in a Cloudflare Worker server bundle.
 *
 * `@cloudflare/vite-plugin` adds `browser` to the Worker export conditions, so
 * `@aws-sdk/core/client` resolves its browser entry, which exports
 * `Symbol.for('node-only')` in place of Node helpers such as
 * `emitWarningIfUnsupportedVersion`. The Rolldown server build does not apply
 * the legacy `package.json#browser` remap, so each client keeps its Node
 * `runtimeConfig.js` and calls those symbols while the client is constructed
 * (`TypeError: <name> is not a function`). The mappings below select the
 * browser or Worker-safe sibling of each file instead:
 *
 * - `runtimeConfig` -> `runtimeConfig.browser` (fetch handler, Web Crypto).
 * - `xml-builder`'s `xml-parser` -> the Node parser; the browser parser needs
 *   `DOMParser`, which workerd does not provide.
 * - S3 `to-stream/toStream` -> the browser variant (Web `ReadableStream`).
 */

export type AwsWorkerImport = {
  source: string;
  importer: string | undefined;
  mode: string;
  consumer: string;
  conditions: readonly string[];
};

// Importers must sit under a `node_modules/@aws-sdk/<package>` directory, so a
// source tree that merely mimics the layout is never rewritten.
const awsXmlBuilderEntry =
  /[/\\]node_modules[/\\]@aws-sdk[/\\]xml-builder[/\\]dist-es[/\\]index\.js$/u;
const awsSdkRuntimeConfigImporter =
  /[/\\]node_modules[/\\]@aws-sdk[/\\](?:client-[^/\\]+[/\\]dist-es[/\\][^/\\]+\.js|nested-clients[/\\]dist-es[/\\]submodules[/\\][^/\\]+[/\\][^/\\]+\.js)$/u;
const awsS3Throw200Importer =
  /[/\\]node_modules[/\\]@aws-sdk[/\\]middleware-sdk-s3[/\\]dist-es[/\\]submodules[/\\]s3[/\\]middleware-throw-200-exceptions[/\\]throw-200-exceptions\.js$/u;

/** Specifiers the resolver inspects; used as the plugin's cheap pre-filter. */
export const AWS_WORKER_ENTRY_SOURCE_FILTER =
  /^(?:\.\/xml-parser|\.\/runtimeConfig(?:\.js)?|\.\.\/to-stream\/toStream(?:\.js)?)$/u;

export function isWorkerServerBuild(
  input: Pick<AwsWorkerImport, 'mode' | 'consumer' | 'conditions'>
) {
  return (
    input.mode === 'build' &&
    input.consumer === 'server' &&
    input.conditions.includes('workerd')
  );
}

/** Resolved file for an AWS SDK import that needs the Worker-safe entry. */
export function resolveAwsSdkWorkerEntry(input: AwsWorkerImport) {
  if (!input.importer || !isWorkerServerBuild(input)) return;

  if (
    input.source === './xml-parser' &&
    awsXmlBuilderEntry.test(input.importer)
  )
    return resolve(dirname(input.importer), 'xml-parser.js');

  if (
    (input.source === './runtimeConfig' ||
      input.source === './runtimeConfig.js') &&
    awsSdkRuntimeConfigImporter.test(input.importer)
  )
    return resolve(dirname(input.importer), 'runtimeConfig.browser.js');

  if (
    (input.source === '../to-stream/toStream' ||
      input.source === '../to-stream/toStream.js') &&
    awsS3Throw200Importer.test(input.importer)
  )
    return resolve(dirname(input.importer), '../to-stream/toStream.browser.js');
}

/**
 * Vite plugin applying {@link resolveAwsSdkWorkerEntry} to Worker server
 * builds. Add it to an app's `plugins` when its Worker constructs an AWS SDK
 * client (SES, S3).
 */
export function awsSdkWorkerEntriesPlugin() {
  return {
    name: 'tuturuuu-start-bridge:aws-sdk-worker-entries',
    apply: 'build',
    resolveId: {
      order: 'pre',
      filter: { id: AWS_WORKER_ENTRY_SOURCE_FILTER },
      handler(source, importer) {
        return resolveAwsSdkWorkerEntry({
          mode: this.environment.mode,
          consumer: this.environment.config.consumer,
          conditions: this.environment.config.resolve.conditions,
          source,
          importer,
        });
      },
    },
  } satisfies Plugin;
}
