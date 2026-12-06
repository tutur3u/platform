import {
  inferenceBaseUrl,
  type DataBoundary,
  type ModelAllowlistEntry,
  type ModelDescriptor,
  type ModelHost,
  type ModelHostKind,
} from '@tuturuuu/research-core';
import {
  clientHeaderEnvName,
  credentialEnvName,
  expectedNodeAccessEnv,
  isProtectedSecretEnvKey,
  serviceBaseUrl,
} from './http';

/**
 * Model host binding. Every allowlisted model names a host kind AND a host
 * that exists in the operator's config, and the host's display name is
 * derived from where it really runs:
 *
 * - `our-gpu-node`: a node registered with `ttr research node add`, reached
 *   at its Cloudflare Tunnel hostname behind Access.
 * - `gateway-routed-third-party`: an AI Gateway provider-qualified model id
 *   (`<provider>/<model>`) for a known provider.
 * - `client-machines`: an endpoint the operator declares in client config.
 *
 * There is no wildcard, "open" kind or default model: an empty list allows no
 * model, and any unknown kind, unregistered host or mismatched boundary is
 * refused.
 */
export type ServerKind = 'vllm' | 'ollama' | 'llamacpp';
export const serverKinds: readonly ServerKind[] = [
  'vllm',
  'ollama',
  'llamacpp',
];

export interface NodeRecord {
  id: string;
  name: string;
  tunnelHostname: string;
  server: ServerKind;
  /** RESEARCH_* variables holding the Access service token ID and secret. */
  accessClientIdEnv: string;
  accessClientSecretEnv: string;
}

export interface ClientEndpoint {
  id: string;
  name: string;
  baseUrl: string;
  /** Header name to RESEARCH_* variable. */
  headersFromEnv?: Readonly<Record<string, string>>;
}

export interface ModelEntry {
  modelId: string;
  purpose: ModelDescriptor['purpose'];
  kind: ModelHostKind;
  host: string;
}

export interface HostConfig {
  boundary: DataBoundary;
  nodes?: readonly NodeRecord[];
  clientEndpoints?: readonly ClientEndpoint[];
  models?: readonly ModelEntry[];
}

/** A resolved serving host: what the router calls and what the UI and CLI name. */
export interface BoundHost {
  host: ModelHost;
  baseUrl: string;
  boundary: DataBoundary;
  models: {
    id: string;
    purpose: ModelDescriptor['purpose'];
    openness: 'open';
  }[];
  /** Request header name to the RESEARCH_* variable that holds its value. */
  headersFromEnv: Record<string, string>;
}

export interface Binding {
  allowlist: ModelAllowlistEntry[];
  hosts: BoundHost[];
}

const boundaryKinds: Record<DataBoundary, ModelHostKind> = {
  'cloudflare-test': 'gateway-routed-third-party',
  'our-machines': 'our-gpu-node',
  'client-machines': 'client-machines',
};
export const dataBoundaries = Object.keys(boundaryKinds) as DataBoundary[];
const purposes = ['extract', 'embed', 'ocr', 'transcribe'] as const;

/** AI Gateway providers Research may route open models through, by provider id. */
export const gatewayProviders: Readonly<Record<string, string>> = {
  deepinfra: 'DeepInfra',
};

export const hostIdPattern = /^[a-z0-9][a-z0-9-]{0,30}[a-z0-9]$/;
const hostnamePattern =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const modelIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;
const gatewayModelIdPattern =
  /^[a-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/;
const clientHeaders = ['authorization', 'x-api-key', 'api-key'];

function fail(message: string): never {
  throw new TypeError(`Invalid model hosts: ${message}`);
}

/** Display names reach CLI output, packets and the UI, so they stay plain text. */
const namePattern = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,59}$/;

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !namePattern.test(value))
    fail(`${field} must be 1-60 letters, digits, spaces or ._()-`);
  return value;
}

/** A public DNS name served through Cloudflare Tunnel: no IP literal, no loopback or .local name. */
export function tunnelHostname(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !hostnamePattern.test(value) ||
    /(?:^|\.)(?:localhost|local|internal|invalid)$/.test(value)
  )
    fail(
      'a node tunnelHostname must be a public DNS name (no IP, port or path)'
    );
  return value;
}

export function checkNode(node: NodeRecord): NodeRecord {
  if (!hostIdPattern.test(node?.id ?? '')) fail('node id');
  text(node.name, `node ${node.id} name`);
  tunnelHostname(node.tunnelHostname);
  if (!serverKinds.includes(node.server)) fail(`node ${node.id} server`);
  const idVar = credentialEnvName(
    node.accessClientIdEnv,
    `node ${node.id} accessClientIdEnv`
  );
  const secretVar = credentialEnvName(
    node.accessClientSecretEnv,
    `node ${node.id} accessClientSecretEnv`
  );
  const expected = expectedNodeAccessEnv(node.id);
  if (idVar !== expected.accessClientIdEnv)
    fail(
      `node ${node.id} accessClientIdEnv must be ${expected.accessClientIdEnv}`
    );
  if (secretVar !== expected.accessClientSecretEnv)
    fail(
      `node ${node.id} accessClientSecretEnv must be ${expected.accessClientSecretEnv}`
    );
  return node;
}

function checkClient(endpoint: ClientEndpoint): ClientEndpoint {
  if (!hostIdPattern.test(endpoint?.id ?? '')) fail('client endpoint id');
  text(endpoint.name, `client endpoint ${endpoint.id} name`);
  serviceBaseUrl(endpoint.baseUrl, `client endpoint ${endpoint.id} baseUrl`);
  for (const [header, variable] of Object.entries(
    endpoint.headersFromEnv ?? {}
  )) {
    if (!clientHeaders.includes(header.toLowerCase()))
      fail(
        `client endpoint ${endpoint.id} may set only ${clientHeaders.join(', ')}`
      );
    clientHeaderEnvName(variable, `client endpoint ${endpoint.id} ${header}`);
  }
  return endpoint;
}

function unique(ids: readonly string[], what: string): void {
  if (new Set(ids).size !== ids.length) fail(`duplicate ${what} id`);
}

/**
 * Binds every model entry to its registered host. Returns the allowlist
 * (for `ProjectPolicy.allowedModels`) and one endpoint per host for the
 * OpenAI-compatible router. Throws on the first entry that is not bound.
 */
export function bindModelHosts(config: HostConfig): Binding {
  const { boundary } = config;
  if (!dataBoundaries.includes(boundary)) fail('boundary');
  const kind = boundaryKinds[boundary];
  const nodes = (config.nodes ?? []).map(checkNode);
  const clients = (config.clientEndpoints ?? []).map(checkClient);
  unique([...nodes.map((n) => n.id), ...clients.map((c) => c.id)], 'host');
  const usedClientCredentials = new Map<string, string>();
  for (const client of clients) {
    for (const [header, variable] of Object.entries(
      client.headersFromEnv ?? {}
    )) {
      const slot = `client endpoint ${client.id} ${header}`;
      const previous = usedClientCredentials.get(variable);
      if (previous)
        fail(
          `credential variable ${variable} is already bound to ${previous} and cannot be reused for ${slot}`
        );
      usedClientCredentials.set(variable, slot);
    }
  }
  const models = config.models ?? [];
  if (!Array.isArray(models) || models.length > 64) fail('models');
  const hosts = new Map<string, BoundHost>();
  const seen = new Set<string>();
  for (const entry of models) {
    if (!entry || typeof entry !== 'object') fail('model entry');
    if (
      typeof entry.modelId !== 'string' ||
      !modelIdPattern.test(entry.modelId) ||
      entry.modelId.includes('@')
    )
      fail(
        'every model entry needs a concrete modelId (no wildcard or @cf id)'
      );
    if (!purposes.includes(entry.purpose)) fail(`${entry.modelId} purpose`);
    if (entry.kind !== kind)
      fail(
        `${entry.modelId} is on a ${String(entry.kind)} host, but the ${boundary} boundary allows only ${kind}`
      );
    const key = JSON.stringify([entry.modelId, entry.host, entry.purpose]);
    if (seen.has(key)) fail(`${entry.modelId} is listed twice`);
    seen.add(key);
    // Every entry is resolved, not only the first one per host: the gateway
    // check reads the provider from each modelId, so a later entry on a
    // cached host still needs its own check.
    const resolved = resolveHost(entry, boundary, nodes, clients);
    const bound = hosts.get(entry.host) ?? resolved;
    bound.models.push({
      id: entry.modelId,
      purpose: entry.purpose,
      openness: 'open',
    });
    hosts.set(entry.host, bound);
  }
  const list = [...hosts.values()];
  return {
    hosts: list,
    allowlist: list.flatMap((bound) =>
      bound.models.map((model) => ({ modelId: model.id, host: bound.host }))
    ),
  };
}

function resolveHost(
  entry: ModelEntry,
  boundary: DataBoundary,
  nodes: readonly NodeRecord[],
  clients: readonly ClientEndpoint[]
): BoundHost {
  if (entry.kind === 'our-gpu-node') {
    if (
      entry.modelId
        .split('/')
        .some(
          (segment) => segment === '' || segment === '.' || segment === '..'
        )
    )
      fail(`${entry.modelId} contains empty or dot path segments`);
    const node = nodes.find(({ id }) => id === entry.host);
    if (!node)
      fail(
        `${entry.modelId} names node ${String(entry.host)}, which is not registered (ttr research node add)`
      );
    return {
      host: {
        id: node.id,
        kind: 'our-gpu-node',
        displayName: `${node.name}, our GPU node at ${node.tunnelHostname} (Cloudflare Tunnel)`,
      },
      baseUrl: nodeBaseUrl(node),
      boundary,
      models: [],
      headersFromEnv: {
        'cf-access-client-id': node.accessClientIdEnv,
        'cf-access-client-secret': node.accessClientSecretEnv,
      },
    };
  }
  if (entry.kind === 'client-machines') {
    if (
      entry.modelId
        .split('/')
        .some(
          (segment) => segment === '' || segment === '.' || segment === '..'
        )
    )
      fail(`${entry.modelId} contains empty or dot path segments`);
    const client = clients.find(({ id }) => id === entry.host);
    if (!client)
      fail(
        `${entry.modelId} names client endpoint ${String(entry.host)}, which is not declared`
      );
    const baseUrl = serviceBaseUrl(
      client.baseUrl,
      `client endpoint ${client.id} baseUrl`
    );
    return {
      host: {
        id: client.id,
        kind: 'client-machines',
        displayName: `${client.name}, client machine at ${new URL(baseUrl).host}`,
      },
      baseUrl,
      boundary,
      models: [],
      headersFromEnv: Object.fromEntries(
        Object.entries(client.headersFromEnv ?? {}).map(([h, v]) => [
          h.toLowerCase(),
          v,
        ])
      ),
    };
  }
  if (entry.kind === 'gateway-routed-third-party') {
    const segments = entry.modelId.split('/');
    const provider = segments[0] ?? '';
    const suffix = segments.slice(1);
    const label = Object.hasOwn(gatewayProviders, provider)
      ? gatewayProviders[provider]
      : undefined;
    if (
      !label ||
      entry.host !== provider ||
      !gatewayModelIdPattern.test(entry.modelId) ||
      suffix.length === 0 ||
      suffix.some(
        (segment) => segment === '' || segment === '.' || segment === '..'
      )
    )
      fail(
        `${entry.modelId} is not an AI Gateway provider-qualified id for a known provider`
      );
    return {
      host: {
        id: provider,
        kind: 'gateway-routed-third-party',
        displayName: `Open models hosted by ${label} (through Cloudflare AI Gateway)`,
      },
      baseUrl: 'https://gateway.ai.cloudflare.com',
      boundary,
      models: [],
      headersFromEnv: {},
    };
  }
  fail(`${String(entry.modelId)} has unknown host kind ${String(entry.kind)}`);
}

/** The node's OpenAI-compatible base URL, only ever its Tunnel hostname over https. */
export function nodeBaseUrl(node: Pick<NodeRecord, 'tunnelHostname'>): string {
  const url = inferenceBaseUrl(
    `https://${tunnelHostname(node.tunnelHostname)}/v1`
  );
  if (!url) fail('node tunnelHostname');
  return url;
}

/**
 * Resolves a bound host's headers from the environment at call time. Re-enforces
 * the host-kind credential allowlist and refuses any client header whose runtime
 * value matches a protected infrastructure, gateway, database, or node secret.
 * Values are never logged.
 */
export function boundHeaders(
  host: BoundHost,
  env: Readonly<Record<string, string | undefined>>
): Record<string, string> {
  const entries = Object.entries(host.headersFromEnv);
  if (host.host.kind === 'gateway-routed-third-party') {
    if (entries.length > 0)
      fail('gateway-routed hosts accept no profile headersFromEnv');
    return {};
  }
  if (host.host.kind === 'our-gpu-node') {
    const expected = expectedNodeAccessEnv(host.host.id);
    const headers: Record<string, string> = {};
    for (const [rawHeader, variable] of entries) {
      const header = rawHeader.toLowerCase();
      if (
        header === 'cf-access-client-id' &&
        variable === expected.accessClientIdEnv
      ) {
        const value = env[variable];
        if (value) headers[header] = value;
      } else if (
        header === 'cf-access-client-secret' &&
        variable === expected.accessClientSecretEnv
      ) {
        const value = env[variable];
        if (value) headers[header] = value;
      } else {
        fail(
          `node ${host.host.id} may send only ${expected.accessClientIdEnv} and ${expected.accessClientSecretEnv}`
        );
      }
    }
    return headers;
  }
  if (host.host.kind === 'client-machines') {
    const protectedValues = new Set<string>();
    for (const [key, val] of Object.entries(env)) {
      if (val && isProtectedSecretEnvKey(key)) protectedValues.add(val);
    }
    const headers: Record<string, string> = {};
    for (const [rawHeader, variable] of entries) {
      const header = rawHeader.toLowerCase();
      if (!clientHeaders.includes(header))
        fail(
          `client endpoint ${host.host.id} may set only ${clientHeaders.join(', ')}`
        );
      clientHeaderEnvName(
        variable,
        `client endpoint ${host.host.id} ${header}`
      );
      const value = env[variable];
      if (!value) continue;
      if (protectedValues.has(value))
        throw new TypeError(
          `Refusing to send a protected credential value in client header ${header}`
        );
      headers[header] = value;
    }
    return headers;
  }
  fail(`unknown bound host kind ${String(host.host.kind)}`);
}
