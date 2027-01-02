import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLoopbackHostname } from '@tuturuuu/start-bridge/dev-server';
import { safeErrorFields } from '@tuturuuu/utils/log-safety';

/**
 * The local dev server (`vp dev`) of a bridged RSC app. Vite+ loads this
 * module with native Node type stripping, so it has no relative imports.
 */
export const DEV_SERVER_CONSTANT = '__START_BRIDGE_DEV_SERVER__';

interface DefineConfig {
  define?: Record<string, unknown>;
}

/**
 * Compiles `isLocalDevServer()` to `true` for `vp dev` and to `false` for
 * every build and preview. The Vite command alone decides, and a build whose
 * configuration sets the constant to anything else stops.
 */
export function startBridgeDevServerPlugin() {
  return {
    name: 'tuturuuu-start-bridge:dev-server',
    enforce: 'post' as const,
    config(
      _config: unknown,
      { command, isPreview }: { command: string; isPreview?: boolean }
    ) {
      const serving = command === 'serve' && isPreview !== true;
      return { define: { [DEV_SERVER_CONSTANT]: JSON.stringify(serving) } };
    },
    configResolved(
      resolved: DefineConfig & {
        command: string;
        environments?: Record<string, DefineConfig>;
      }
    ) {
      if (resolved.command !== 'build') return;
      for (const [name, { define }] of [
        ['shared', resolved] as const,
        ...Object.entries(resolved.environments ?? {}),
      ]) {
        const value = define?.[DEV_SERVER_CONSTANT];
        // An environment without its own define inherits the shared one.
        if (name !== 'shared' && value === undefined) continue;
        if (value !== 'false')
          throw new Error(
            `[start-bridge] A build must not set ${DEV_SERVER_CONSTANT} (${name})`
          );
      }
    },
  };
}

type NoExternal = true | string | RegExp | Array<string | RegExp>;
type External = true | string[];

interface DevEnvironmentOptions {
  resolve?: { noExternal?: NoExternal; external?: External };
  optimizeDeps?: { exclude?: string[] };
}

/** Built workspace packages Node loads itself in development. */
export const DEV_EXTERNAL = [
  '@tuturuuu/internal-api',
  '@tuturuuu/types',
  '@tuturuuu/devbox',
] as const;

export const DEV_NO_EXTERNAL: readonly (string | RegExp)[] = [
  'react',
  'react-dom',
  'server-only',
  'client-only',
  /^@vitejs\/plugin-rsc(?:\/|$)/u,
  /^@tanstack\//u,
  /^@tuturuuu\/(?!(?:internal-api|types|devbox)(?:\/|$))/u,
  /^next(?:\/|$)/u,
  /^next-intl/u,
  /^nuqs/u,
];

function isDevExternal(entry: string): boolean {
  return DEV_EXTERNAL.some(
    (pkg) => entry === pkg || entry.startsWith(`${pkg}/`)
  );
}

function noExternalEntries(
  value: NoExternal | undefined
): Array<string | RegExp> {
  if (value === undefined || value === true) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.filter(
    (entry) => typeof entry !== 'string' || !isDevExternal(entry)
  );
}

/**
 * `startBridgeRscPlugin` bundles every rsc dependency (`noExternal: true`) for
 * Worker builds, and Start does the same for ssr. The dev runner needs the
 * explicit list instead: plugin-rsc's framework packages (kept in
 * `rsc.optimizeDeps.exclude`), the existing entries and the packages above.
 */
export function mergeDevRscNoExternal(
  existing: NoExternal | undefined,
  inheritedFromSsr?: NoExternal,
  inheritedFromOptimizeExclude?: readonly string[]
): Array<string | RegExp> {
  const merged = new Map<string, string | RegExp>();
  for (const entry of [
    ...(inheritedFromOptimizeExclude ?? []).filter(
      (name) => name.length > 0 && !isDevExternal(name)
    ),
    ...noExternalEntries(inheritedFromSsr),
    ...noExternalEntries(existing),
    ...DEV_NO_EXTERNAL,
  ]) {
    const key = typeof entry === 'string' ? `s:${entry}` : `r:${entry}`;
    if (!merged.has(key)) merged.set(key, entry);
  }
  return [...merged.values()];
}

export function mergeDevExternal(existing: External | undefined): External {
  if (existing === true) return true;
  return [...new Set([...(existing ?? []), ...DEV_EXTERNAL])];
}

const DEP_VERSION_QUERY = /^\?v=[0-9a-f]+$/u;

/**
 * Vite appends `?v=<hash>` to raw node_modules files, but plugin-rsc reads
 * resolved ids as file paths while expanding `export *`. Only that exact query
 * on a raw node_modules path is removed; `/.vite/` and virtual ids stay.
 */
export function stripRscDevVersionQuery(id: string): string {
  if (!id.startsWith('/') || id.includes('\0')) return id;
  const queryIndex = id.indexOf('?');
  if (queryIndex === -1 || id.includes('#')) return id;
  const filePath = id.slice(0, queryIndex);
  if (!filePath.includes('/node_modules/') || filePath.includes('/.vite/'))
    return id;
  return DEP_VERSION_QUERY.test(id.slice(queryIndex)) ? filePath : id;
}

interface ResolvedModule {
  id: string;
  external?: boolean | 'absolute';
}

interface DevResolveContext {
  environment?: { name: string };
  resolve(
    source: string,
    importer?: string,
    options?: { skipSelf?: boolean }
  ): Promise<ResolvedModule | null>;
}

type WorkerFetch = (
  request: Request,
  env: Record<string, unknown>,
  ctx: { waitUntil(work: Promise<unknown>): void }
) => Promise<Response> | Response;

interface ModuleRunner {
  import(url: string): Promise<unknown>;
}

interface DevServer {
  environments: Record<string, unknown>;
  middlewares: {
    use(
      handler: (
        req: IncomingMessage,
        res: ServerResponse,
        next: (error?: unknown) => void
      ) => void
    ): unknown;
  };
}

/** The module runner of a runnable environment (Vite's default for ssr). */
function runnerOf(environment: unknown): ModuleRunner | null {
  if (!environment || typeof environment !== 'object') return null;
  const runner: unknown = Reflect.get(environment, 'runner');
  return runner &&
    typeof runner === 'object' &&
    typeof Reflect.get(runner, 'import') === 'function'
    ? (runner as ModuleRunner)
    : null;
}

/** The request origin when its Host header is a loopback one, else `null`. */
export function loopbackOrigin(host: string | undefined): string | null {
  try {
    const url = new URL(`http://${host ?? '127.0.0.1'}`);
    return isLoopbackHostname(url.hostname) && url.pathname === '/'
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

const VITE_PATHS = ['/@', '/__', '/node_modules/', '/src/', '/cloudflare/'];

function publicFile(publicDir: string, pathname: string): string | null {
  try {
    const file = resolve(publicDir, `.${decodeURIComponent(pathname)}`);
    return file.startsWith(publicDir + sep) && statSync(file).isFile()
      ? file
      : null;
  } catch {
    return null;
  }
}

async function toRequest(req: IncomingMessage, origin: string) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value))
      for (const item of value) headers.append(key, item);
    else if (value !== undefined) headers.set(key, value);
  }
  const method = req.method ?? 'GET';
  if (method === 'GET' || method === 'HEAD')
    return new Request(`${origin}${req.url ?? '/'}`, { method, headers });
  const chunks: Buffer[] = [];
  for await (const chunk of req)
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return new Request(`${origin}${req.url ?? '/'}`, {
    method,
    headers,
    body: Buffer.concat(chunks),
  });
}

async function sendResponse(response: Response, res: ServerResponse) {
  res.statusCode = response.status;
  for (const [key, value] of response.headers.entries())
    if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value);
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader('set-cookie', cookies);
  res.end(Buffer.from(await response.arrayBuffer()));
}

export interface StartBridgeLocalWorkerOptions {
  /** The app directory. */
  appDir: string;
  /** App-relative Worker entry (default `cloudflare/worker.ts`). */
  worker?: string;
  /**
   * Passes `localDevEnvironment` (the process environment and the local Web
   * app) as bindings, as `next dev` did. Default `true`.
   */
  processEnvironment?: boolean;
  name?: string;
}

/**
 * Serves the app's Worker entry from Vite's own ssr and rsc runners. Void
 * 1.1.12 gives @cloudflare/vite-plugin no `childEnvironments: ['rsc']` for
 * TanStack Start, so its dev server cannot load rsc modules. Use this plugin
 * in place of `voidPlugin()` for `vp dev` only; builds and previews keep Void.
 */
export function startBridgeLocalWorkerPlugin(
  options: StartBridgeLocalWorkerOptions
) {
  const { appDir, processEnvironment = true } = options;
  const publicDir = resolve(appDir, 'public');
  const worker = resolve(appDir, options.worker ?? 'cloudflare/worker.ts');
  return {
    name: options.name ?? 'tuturuuu-start-bridge:local-worker',
    apply: 'serve' as const,
    enforce: 'post' as const,
    resolveId: {
      order: 'pre' as const,
      async handler(
        this: DevResolveContext,
        source: string,
        importer?: string,
        resolveOptions: { scan?: boolean } = {}
      ) {
        if (
          this.environment?.name !== 'rsc' ||
          resolveOptions.scan === true ||
          source.startsWith('\0') ||
          source.startsWith('virtual:')
        )
          return null;
        const resolved = await this.resolve(source, importer, {
          ...resolveOptions,
          skipSelf: true,
        });
        if (!resolved || resolved.external) return resolved;
        const id = stripRscDevVersionQuery(resolved.id);
        return id === resolved.id ? resolved : { ...resolved, id };
      },
    },
    configEnvironment(name: string, config: DevEnvironmentOptions) {
      if ((name !== 'rsc' && name !== 'ssr') || !config.resolve) return null;
      if (name === 'rsc')
        config.resolve.noExternal = mergeDevRscNoExternal(
          config.resolve.noExternal,
          undefined,
          config.optimizeDeps?.exclude
        );
      config.resolve.external = mergeDevExternal(config.resolve.external);
      return null;
    },
    configResolved(resolved: {
      environments: Record<string, DevEnvironmentOptions>;
    }) {
      const { rsc, ssr } = resolved.environments;
      if (rsc?.resolve) {
        rsc.resolve.noExternal = mergeDevRscNoExternal(
          rsc.resolve.noExternal,
          ssr?.resolve?.noExternal,
          rsc.optimizeDeps?.exclude
        );
        rsc.resolve.external = mergeDevExternal(rsc.resolve.external);
      }
      if (ssr?.resolve)
        ssr.resolve.external = mergeDevExternal(ssr.resolve.external);
    },
    configureServer(server: DevServer) {
      const serve = async (
        req: IncomingMessage,
        res: ServerResponse,
        next: (error?: unknown) => void
      ) => {
        const origin = loopbackOrigin(req.headers.host);
        if (!origin) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        const pathname = (req.url ?? '/').split('?', 1)[0] ?? '/';
        // Vite serves its own modules and public files, with content types.
        if (
          VITE_PATHS.some((prefix) => pathname.startsWith(prefix)) ||
          publicFile(publicDir, pathname)
        )
          return next();
        const runner = runnerOf(server.environments.ssr);
        if (!runner) return next();
        try {
          const entry = (await runner.import(worker)) as {
            default: { fetch: WorkerFetch };
          };
          const environment = processEnvironment
            ? (
                (await runner.import(
                  fileURLToPath(
                    new URL('../server/dev-environment.ts', import.meta.url)
                  )
                )) as {
                  localDevEnvironment(env: NodeJS.ProcessEnv): object;
                }
              ).localDevEnvironment(process.env)
            : {};
          const response = await entry.default.fetch(
            await toRequest(req, origin),
            {
              ...environment,
              ASSETS: {
                fetch: async (input: Request | string | URL) => {
                  const url = new URL(
                    input instanceof Request ? input.url : input
                  );
                  const file = publicFile(publicDir, url.pathname);
                  return file
                    ? new Response(await readFile(file))
                    : new Response('Not Found', { status: 404 });
                },
              },
            },
            {
              waitUntil: (work) => {
                void work.catch((error) =>
                  console.error(
                    '[start-bridge] background work failed',
                    safeErrorFields(error, { message: true })
                  )
                );
              },
            }
          );
          await sendResponse(response, res);
        } catch (error) {
          next(error);
        }
      };
      server.middlewares.use((req, res, next) => void serve(req, res, next));
    },
  };
}
