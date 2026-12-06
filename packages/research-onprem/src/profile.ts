import {
  groupAllowlistByHost,
  type DataBoundary,
} from '@tuturuuu/research-core';
import {
  bindModelHosts,
  checkNode,
  hostIdPattern,
  serverKinds,
  type Binding,
  type ClientEndpoint,
  type ModelEntry,
  type NodeRecord,
  type ServerKind,
} from './hosts';
import {
  allowlistedInfraCredentialEnv,
  infraCredentialAllowlist,
  serviceBaseUrl,
} from './http';
import { checkS3Config, type S3Config } from './s3';
import type { QdrantConfig } from './qdrant';

export const profiles = ['demo', 'onprem', 'gpu-node'] as const;
export type Profile = (typeof profiles)[number];

/** `up` profiles run off Cloudflare, so only the on-prem boundaries apply. */
export const profileBoundaries: readonly DataBoundary[] = [
  'our-machines',
  'client-machines',
];

export type VectorsConfig =
  | { kind: 'pgvector' }
  | ({ kind: 'qdrant' } & QdrantConfig);

export interface GpuNodeOriginAccess {
  /** Cloudflare Zero Trust team name (cloudflared appends .cloudflareaccess.com). */
  teamName: string;
  /** Cloudflare Access application AUD tag (64 lowercase hex characters). */
  audTag: string;
}

export interface GpuNodeServe {
  /** The model server's loopback listen address, e.g. http://127.0.0.1:8000. */
  listen: string;
  /** Models this box serves; each must also be an allowlisted model on this node. */
  models: string[];
  /** Absolute path of the tunnel credentials file `cloudflared tunnel create` writes. */
  tunnelCredentialsFile: string;
  /** Origin Access JWT verification settings for cloudflared (required before any tunnel goes live). */
  access: GpuNodeOriginAccess;
}

export interface ProfileConfig {
  version: 1;
  profile: Profile;
  boundary: DataBoundary;
  paths?: { data?: string; out?: string };
  postgres?: { urlEnv: string };
  blobs?: S3Config;
  vectors?: VectorsConfig;
  /** Infrastructure `up` writes a compose service for; anything else is external. */
  services?: { postgres?: boolean; qdrant?: boolean };
  nodes?: NodeRecord[];
  clientEndpoints?: ClientEndpoint[];
  models?: ModelEntry[];
  /** gpu-node only: the node this box is and what it serves. */
  node?: NodeRecord;
  serve?: GpuNodeServe;
}

export interface ValidProfile {
  config: ProfileConfig;
  binding: Binding;
  credentials: string[];
}

function fail(message: string): never {
  throw new TypeError(`Invalid research profile: ${message}`);
}

const pathPattern = /^[A-Za-z0-9._/-]{1,200}$/;
const listenPattern = /^http:\/\/127\.0\.0\.1:(\d{2,5})$/;
const accessTeamNamePattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const accessAudTagPattern = /^[0-9a-f]{64}$/;

function relativePath(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !pathPattern.test(value) ||
    value.split('/').includes('..')
  )
    fail(`${field} must be a plain path without ..`);
  return value;
}

export function listenPort(listen: unknown): number {
  const port = Number(
    typeof listen === 'string' ? listenPattern.exec(listen)?.[1] : NaN
  );
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65_535)
    fail(
      'serve.listen must be http://127.0.0.1:<port> (loopback only, port 1024-65535)'
    );
  return port;
}

/**
 * Validates a profile config (`ttr research up --config <file>`). Every model
 * is bound to a registered host, every service URL follows the loopback-http
 * rule, and every credential is a RESEARCH_* variable name.
 */
export function parseProfileConfig(value: unknown): ValidProfile {
  const config = value as ProfileConfig;
  if (!config || typeof config !== 'object' || Array.isArray(config))
    fail('expected an object');
  if (config.version !== 1) fail('version must be 1');
  if (!profiles.includes(config.profile))
    fail(`profile must be ${profiles.join(', ')}`);
  if (!profileBoundaries.includes(config.boundary))
    fail(`boundary must be ${profileBoundaries.join(' or ')}`);
  const credentials = new Set<string>();
  if (config.paths) {
    if (config.paths.data !== undefined)
      relativePath(config.paths.data, 'paths.data');
    if (config.paths.out !== undefined)
      relativePath(config.paths.out, 'paths.out');
  }
  if (config.profile === 'onprem') {
    if (!config.postgres) fail('onprem needs postgres.urlEnv');
    credentials.add(
      allowlistedInfraCredentialEnv(
        config.postgres.urlEnv,
        infraCredentialAllowlist.postgresUrl,
        'postgres.urlEnv'
      )
    );
    if (!config.blobs) fail('onprem needs an S3-compatible blobs store');
    checkS3Config(config.blobs);
    credentials.add(config.blobs.accessKeyIdEnv);
    credentials.add(config.blobs.secretAccessKeyEnv);
    if (config.blobs.sessionTokenEnv)
      credentials.add(config.blobs.sessionTokenEnv);
    const vectors = config.vectors ?? { kind: 'pgvector' };
    if (vectors.kind === 'qdrant') {
      serviceBaseUrl(vectors.url, 'vectors.url');
      if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(vectors.collection ?? ''))
        fail('vectors.collection');
      if (vectors.apiKeyEnv !== undefined)
        credentials.add(
          allowlistedInfraCredentialEnv(
            vectors.apiKeyEnv,
            infraCredentialAllowlist.qdrantApiKey,
            'vectors.apiKeyEnv'
          )
        );
    } else if (vectors.kind !== 'pgvector')
      fail('vectors.kind must be pgvector or qdrant');
    if (config.services?.qdrant && vectors.kind !== 'qdrant')
      fail('services.qdrant needs vectors.kind qdrant');
  } else if (
    config.postgres ||
    config.blobs ||
    config.vectors ||
    config.services
  )
    fail(`${config.profile} takes no postgres, blobs, vectors or services`);
  const binding = bindModelHosts(config);
  for (const host of binding.hosts)
    for (const variable of Object.values(host.headersFromEnv))
      credentials.add(variable);
  if (config.profile === 'gpu-node') checkGpuNode(config, binding);
  else if (config.node || config.serve)
    fail('node and serve are gpu-node only');
  return { config, binding, credentials: [...credentials].sort() };
}

function checkGpuNode(config: ProfileConfig, binding: Binding): void {
  if (config.boundary !== 'our-machines')
    fail('gpu-node serves the our-machines boundary');
  const node = config.node;
  if (!node) fail('gpu-node needs node (the registered node this box is)');
  checkNode(node);
  if (
    !(config.nodes ?? []).some(
      (entry) => JSON.stringify(entry) === JSON.stringify(node)
    )
  )
    fail('node must be one of the registered nodes, unchanged');
  const serve = config.serve;
  if (!serve) fail('gpu-node needs serve');
  listenPort(serve.listen);
  if (
    !/^\/[A-Za-z0-9._/-]{1,200}\.json$/.test(
      serve.tunnelCredentialsFile ?? ''
    ) ||
    serve.tunnelCredentialsFile.split('/').includes('..')
  )
    fail('serve.tunnelCredentialsFile must be an absolute .json path');
  if (
    !serve.access ||
    typeof serve.access !== 'object' ||
    Array.isArray(serve.access)
  )
    fail('serve.access needs teamName and audTag for origin Access JWT checks');
  if (
    typeof serve.access.teamName !== 'string' ||
    !accessTeamNamePattern.test(serve.access.teamName)
  )
    fail('serve.access.teamName must be a Cloudflare Zero Trust team name');
  if (
    typeof serve.access.audTag !== 'string' ||
    !accessAudTagPattern.test(serve.access.audTag)
  )
    fail('serve.access.audTag must be a 64-character lowercase hex Access AUD');
  if (
    !Array.isArray(serve.models) ||
    serve.models.length === 0 ||
    serve.models.length > 8
  )
    fail('serve.models lists 1-8 models');
  const served = binding.hosts.find((host) => host.host.id === node.id);
  for (const model of serve.models)
    if (!served?.models.some(({ id }) => id === model))
      fail(
        `serve.models ${String(model)} is not an allowlisted model on node ${node.id}`
      );
  if (node.server !== 'ollama' && serve.models.length !== 1)
    fail(`a ${node.server} server serves exactly one model`);
}

export interface UpPlan {
  profile: Profile;
  boundary: DataBoundary;
  starts: string;
  adapters: Record<string, string>;
  modelHosts: { host: string; kind: string; models: string[] }[];
  credentials: string[];
  manifests: string[];
}

/** What `up` will start, as data. It never starts anything itself. */
export function upPlan({ config, binding, credentials }: ValidProfile): UpPlan {
  const groups = groupAllowlistByHost({
    projectId: 'plan',
    dataBoundary: config.boundary,
    allowedModels: binding.allowlist,
    embedAllowedApps: [],
  });
  const vectors = config.vectors ?? { kind: 'pgvector' as const };
  const adapters: Record<string, string> =
    config.profile === 'onprem'
      ? {
          store: `Postgres (connection URL in ${config.postgres?.urlEnv})`,
          blobs: `S3-compatible bucket ${config.blobs?.bucket} at ${config.blobs ? new URL(config.blobs.endpoint).host : ''}`,
          queue:
            'Postgres pipeline queue (FOR UPDATE SKIP LOCKED, durable stop fence)',
          vectors:
            vectors.kind === 'qdrant'
              ? `Qdrant collection ${vectors.collection} at ${new URL(vectors.url).host}`
              : 'pgvector (research_vectors.embeddings)',
          models: 'OpenAI-compatible router, one endpoint per bound host',
        }
      : config.profile === 'demo'
        ? {
            store: 'In-memory store',
            blobs: `Local files under ${config.paths?.out ?? 'research-out'}`,
            queue: 'In-memory pipeline with a STOP file fence',
            vectors: 'In-memory index',
            models: 'OpenAI-compatible router, one endpoint per bound host',
          }
        : {
            models: `${config.node?.server} on ${config.serve?.listen}, published only through Cloudflare Tunnel ${config.node?.tunnelHostname}`,
          };
  return {
    profile: config.profile,
    boundary: config.boundary,
    starts:
      'nothing: ttr research up validates the config and writes service manifests; an operator starts them',
    adapters,
    modelHosts: groups.map(({ host, models }) => ({
      host: host.displayName,
      kind: host.kind,
      models: models.map((model) => model.modelId),
    })),
    credentials,
    manifests: manifestNames(config),
  };
}

export function manifestNames(config: ProfileConfig): string[] {
  if (config.profile === 'onprem')
    return ['compose.yaml', 'research.env.example'];
  if (config.profile === 'gpu-node')
    return [
      'research-model-server.service',
      'research-cloudflared.service',
      'cloudflared-config.yml',
      'research.env.example',
    ];
  return [];
}

export { hostIdPattern, serverKinds, type ServerKind };
