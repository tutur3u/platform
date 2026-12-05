import type {
  DataBoundary,
  ModelAllowlistEntry,
  ModelHost,
  ModelRouter,
} from '@tuturuuu/research-core';
import {
  baselineModelId,
  baselinePromptVersion,
  LexicalBaselineRouter,
  type BenchConfig,
} from '@tuturuuu/research-bench';
import { validateEndpointUrl } from '../recognition-http';
import { BenchHttpRouter, benchExtractionPromptVersion } from './bench-http';
import { allowedHeader, recognitionHeaderNames } from './models-config';

/**
 * Local configuration for `ttr research bench run --config <file>`. It is the
 * project allowlist for a local run: every model names its serving host with
 * that host's real kind, and every remote model states its openness. Nothing
 * is allowed by default. Secrets stay in the environment: `headersFromEnv`
 * maps a header to the name of a `RESEARCH_*` variable.
 */
export interface BenchModelsConfig {
  boundary: DataBoundary;
  endpoints: BenchEndpoint[];
}

export type BenchEndpoint =
  | {
      host: ModelHost;
      /** The built-in lexical baseline, run in this process on the named host. */
      baseline: true;
    }
  | {
      host: ModelHost;
      baseUrl: string;
      headersFromEnv?: Record<string, string>;
      models: { id: string; openness: 'open' | 'closed' }[];
    };

const boundaries: readonly DataBoundary[] = [
  'cloudflare-test',
  'our-machines',
  'client-machines',
];
const hostKinds: readonly ModelHost['kind'][] = [
  'our-gpu-node',
  'gateway-routed-third-party',
  'client-machines',
];

function fail(message: string): never {
  throw new TypeError(`Invalid bench config: ${message}`);
}

function validHost(host: ModelHost | undefined): host is ModelHost {
  return Boolean(
    host &&
    typeof host.id === 'string' &&
    /^[\w.-]{1,64}$/.test(host.id) &&
    typeof host.displayName === 'string' &&
    host.displayName.trim().length > 0 &&
    host.displayName.length <= 120 &&
    hostKinds.includes(host.kind)
  );
}

export function parseBenchConfig(value: unknown): BenchModelsConfig {
  const config = value as BenchModelsConfig;
  if (!config || typeof config !== 'object') fail('expected an object');
  if (!boundaries.includes(config.boundary)) fail('boundary');
  if (
    !Array.isArray(config.endpoints) ||
    config.endpoints.length === 0 ||
    config.endpoints.length > 16
  )
    fail('endpoints');
  const hostIds = new Set<string>();
  for (const endpoint of config.endpoints) {
    if (!validHost(endpoint?.host))
      fail('every endpoint names its serving host (id, displayName, kind)');
    if (hostIds.has(endpoint.host.id))
      fail(`duplicate host ${endpoint.host.id}`);
    hostIds.add(endpoint.host.id);
    if ('baseline' in endpoint) {
      if (
        endpoint.baseline !== true ||
        endpoint.host.kind === 'gateway-routed-third-party'
      )
        fail('the baseline runs on this machine, never on a gateway host');
      continue;
    }
    validateEndpointUrl(endpoint.baseUrl);
    if (
      !Array.isArray(endpoint.models) ||
      endpoint.models.length === 0 ||
      endpoint.models.length > 32 ||
      endpoint.models.some(
        (model) =>
          typeof model?.id !== 'string' ||
          !/^[\w./:@-]{1,128}$/.test(model.id) ||
          (model.openness !== 'open' && model.openness !== 'closed')
      )
    )
      fail('every model has an id and an explicit openness (open or closed)');
    for (const [header, variable] of Object.entries(
      endpoint.headersFromEnv ?? {}
    ))
      if (!allowedHeader(header, variable))
        fail(
          `headersFromEnv maps one of ${recognitionHeaderNames.join(', ')} to a RESEARCH_* variable`
        );
  }
  return config;
}

/** The local run's allowlist: every model on its declared host. Closed models are listed but refused by the routers. */
export function benchAllowlist(
  config: BenchModelsConfig
): ModelAllowlistEntry[] {
  return config.endpoints.flatMap((endpoint) =>
    'baseline' in endpoint
      ? [{ modelId: baselineModelId, host: endpoint.host }]
      : endpoint.models.map((model) => ({
          modelId: model.id,
          host: endpoint.host,
        }))
  );
}

export function benchConfigs(
  config: BenchModelsConfig,
  selection?: string
): BenchConfig[] {
  const available = config.endpoints.flatMap((endpoint) =>
    'baseline' in endpoint
      ? [
          {
            id: `${baselineModelId}@${endpoint.host.id}`,
            extract: { modelId: baselineModelId, hostId: endpoint.host.id },
            promptVersion: baselinePromptVersion,
          },
        ]
      : endpoint.models
          .filter((model) => model.openness === 'open')
          .map((model) => ({
            id: `${model.id}@${endpoint.host.id}`,
            extract: { modelId: model.id, hostId: endpoint.host.id },
            promptVersion: benchExtractionPromptVersion,
          }))
  );
  if (!selection) return available;
  return selection.split(',').map((wanted) => {
    const matches = available.filter(
      (entry) => entry.id === wanted || entry.extract.modelId === wanted
    );
    if (matches.length !== 1)
      throw new TypeError(
        matches.length === 0
          ? `--models: ${wanted} is not an open model in the bench config`
          : `--models: ${wanted} runs on several hosts; use <model>@<host>`
      );
    return matches[0] as BenchConfig;
  });
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Dispatches each call to the router for its pinned host. */
export function benchRouter(
  config: BenchModelsConfig,
  env: Readonly<Record<string, string | undefined>>,
  request?: Fetch
): ModelRouter {
  const routers = new Map<string, ModelRouter>();
  for (const endpoint of config.endpoints) {
    if ('baseline' in endpoint) {
      routers.set(endpoint.host.id, new LexicalBaselineRouter(endpoint.host));
      continue;
    }
    const headers: Record<string, string> = {};
    for (const [header, variable] of Object.entries(
      endpoint.headersFromEnv ?? {}
    )) {
      // Checked again here so a config that skipped parsing cannot read other variables.
      if (!allowedHeader(header, variable)) continue;
      const value = env[variable];
      if (value) headers[header] = value;
    }
    routers.set(
      endpoint.host.id,
      new BenchHttpRouter(
        {
          host: endpoint.host,
          baseUrl: endpoint.baseUrl,
          boundary: config.boundary,
          models: endpoint.models,
          headers,
        },
        request
      )
    );
  }
  const pick = (hostId: string) => {
    const router = routers.get(hostId);
    if (!router) throw new TypeError(`No endpoint for host ${hostId}`);
    return router;
  };
  return {
    extract: (call, pages, promptVersion) =>
      pick(call.hostId).extract(call, pages, promptVersion),
    embed: (call, text) => pick(call.hostId).embed(call, text),
  };
}
