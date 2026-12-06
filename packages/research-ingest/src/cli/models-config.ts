import {
  PipelineInputError,
  type DataBoundary,
  type ModelCall,
  type ModelHost,
} from '@tuturuuu/research-core';
import { boundHeaders, type BoundHost } from '@tuturuuu/research-onprem';
import type {
  RecognitionInput,
  RecognitionPurpose,
  RecognitionRouter,
} from '../recognition';
import {
  OpenAiCompatibleRecognitionRouter,
  validateEndpointUrl,
} from '../recognition-http';
import type { PinnedModel } from '../recognizer';

/**
 * Local model configuration for `ttr research ingest --models <file>`. Secrets
 * are never stored here: headers name environment variables that hold them.
 */
export interface ModelsConfig {
  boundary: DataBoundary;
  endpoints: {
    host: ModelHost;
    baseUrl: string;
    headersFromEnv?: Record<string, string>;
    boundHost?: BoundHost;
    models: { id: string; purpose: RecognitionPurpose }[];
  }[];
  ocr?: PinnedModel;
  transcribe?: PinnedModel;
}

const boundaries: readonly DataBoundary[] = [
  'cloudflare-test',
  'our-machines',
  'client-machines',
];
const hostKinds = [
  'our-gpu-node',
  'gateway-routed-third-party',
  'client-machines',
];

function fail(message: string): never {
  throw new TypeError(`Invalid models config: ${message}`);
}

export function parseModelsConfig(value: unknown): ModelsConfig {
  const config = value as ModelsConfig;
  if (!config || typeof config !== 'object') fail('expected an object');
  if (!boundaries.includes(config.boundary)) fail('boundary');
  if (
    !Array.isArray(config.endpoints) ||
    config.endpoints.length === 0 ||
    config.endpoints.length > 16
  )
    fail('endpoints');
  for (const endpoint of config.endpoints) {
    const host = endpoint?.host;
    if (
      !host ||
      typeof host.id !== 'string' ||
      !host.id ||
      typeof host.displayName !== 'string' ||
      !host.displayName.trim() ||
      !hostKinds.includes(host.kind)
    ) {
      fail('every endpoint names its serving host (id, displayName, kind)');
    }
    validateEndpointUrl(endpoint.baseUrl);
    if (
      !Array.isArray(endpoint.models) ||
      endpoint.models.some(
        (model) =>
          typeof model?.id !== 'string' ||
          !['ocr', 'transcribe'].includes(model.purpose)
      )
    ) {
      fail('models');
    }
    for (const [header, variable] of Object.entries(
      endpoint.headersFromEnv ?? {}
    )) {
      if (!allowedHeader(header, variable))
        fail(
          `headersFromEnv maps one of ${recognitionHeaderNames.join(', ')} to a RESEARCH_* environment variable`
        );
    }
  }
  for (const purpose of ['ocr', 'transcribe'] as const) {
    const pinned = config[purpose];
    if (!pinned) continue;
    const listed = config.endpoints.some(
      (endpoint) =>
        endpoint.host.id === pinned.hostId &&
        endpoint.models.some(
          (model) => model.id === pinned.modelId && model.purpose === purpose
        )
    );
    if (!listed) fail(`${purpose} must name a listed model on its listed host`);
  }
  return config;
}

/** Credential headers a models config may set. Anything else stays unset. */
export const recognitionHeaderNames = [
  'authorization',
  'x-api-key',
  'api-key',
  'cf-aig-authorization',
] as const;

/**
 * Secrets come only from `RESEARCH_*` variables, so a models file cannot
 * forward unrelated credentials (such as a forge token) to an endpoint.
 */
export function allowedHeader(header: string, variable: string): boolean {
  return (
    (recognitionHeaderNames as readonly string[]).includes(
      header.toLowerCase()
    ) && /^RESEARCH_[A-Z0-9_]+$/.test(variable)
  );
}

/** Routes each call to the endpoint of its pinned host; an unknown host is refused before any request. */
export class HostRoutedRecognitionRouter implements RecognitionRouter {
  private readonly routers: Map<string, OpenAiCompatibleRecognitionRouter>;

  constructor(
    config: ModelsConfig,
    env: Readonly<Record<string, string | undefined>>,
    request?: (url: string, init: RequestInit) => Promise<Response>
  ) {
    this.routers = new Map(
      config.endpoints.map((endpoint) => {
        if (!endpoint.boundHost)
          throw new TypeError(
            `Recognition endpoint ${endpoint.host.id} must be bound to a registered profile host`
          );
        const headers = boundHeaders(endpoint.boundHost, env);
        return [
          endpoint.host.id,
          new OpenAiCompatibleRecognitionRouter(
            {
              host: endpoint.boundHost.host,
              baseUrl: endpoint.boundHost.baseUrl,
              boundary: config.boundary,
              models: endpoint.models.map((model) => ({
                id: model.id,
                purpose: model.purpose,
                openness: 'open' as const,
              })),
              headers,
            },
            request
          ),
        ];
      })
    );
  }

  private route(call: ModelCall): OpenAiCompatibleRecognitionRouter {
    const router = this.routers.get(call.hostId);
    if (!router)
      throw new PipelineInputError(
        'Research recognition host is not configured'
      );
    return router;
  }

  async ocr(call: ModelCall, image: RecognitionInput) {
    return this.route(call).ocr(call, image);
  }

  async transcribe(call: ModelCall, audio: RecognitionInput) {
    return this.route(call).transcribe(call, audio);
  }
}

export function allowlistFromConfig(config: ModelsConfig) {
  return config.endpoints.flatMap((endpoint) =>
    endpoint.models.map((model) => ({ modelId: model.id, host: endpoint.host }))
  );
}
