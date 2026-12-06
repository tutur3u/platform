import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256 } from '@tuturuuu/research-core';
import {
  generateDataset,
  type DatasetManifest,
} from '@tuturuuu/research-generator';
import {
  realDataAllowed,
  realDataRefusal,
  type ValidProfile,
} from '@tuturuuu/research-onprem';
import { validateEndpointUrl } from '../recognition-http';
import type { BenchModelsConfig } from './bench-config';
import type { ModelsConfig } from './models-config';

function fail(message: string): never {
  throw new TypeError(`Invalid models config: ${message}`);
}

/**
 * Binds an `ingest --models` file to the hosts registered in the operator's
 * profile config (`node add --register`, `clientEndpoints`). Every endpoint
 * must be a registered node or declared client endpoint of the profile's
 * boundary, at exactly its registered base URL, serving only models the
 * profile allowlists on that host for the same purpose. The host's display
 * name and request headers come only from the registry, never from the models
 * file. Any unregistered endpoint (or an endpoint whose kind/boundary does not
 * match the profile, such as a gateway under an on-prem profile) is refused
 * before any file is read.
 */
export function bindModelsToProfile(
  models: ModelsConfig,
  profile: ValidProfile
): ModelsConfig {
  if (models.boundary !== profile.config.boundary)
    fail(
      `boundary ${models.boundary} does not match the profile config's ${profile.config.boundary}`
    );
  const endpoints = models.endpoints.map((endpoint) => {
    if (Object.keys(endpoint.headersFromEnv ?? {}).length > 0)
      fail(
        'headersFromEnv is not accepted in the models file; headers come only from the profile config host registry'
      );
    const bound = profile.binding.hosts.find(
      ({ host }) =>
        host.id === endpoint.host.id && host.kind === endpoint.host.kind
    );
    if (!bound)
      fail(
        `${endpoint.host.id} is not a ${endpoint.host.kind} host registered in the profile config (ttr research node add --register, or clientEndpoints)`
      );
    if (validateEndpointUrl(endpoint.baseUrl) !== bound.baseUrl)
      fail(
        `${endpoint.host.id} must use its registered base URL ${bound.baseUrl}`
      );
    for (const model of endpoint.models)
      if (
        !bound.models.some(
          ({ id, purpose }) => id === model.id && purpose === model.purpose
        )
      )
        fail(
          `${model.id} (${model.purpose}) is not allowlisted on ${endpoint.host.id} in the profile config`
        );
    const { headersFromEnv: _ignored, ...rest } = endpoint;
    return {
      ...rest,
      host: bound.host,
      baseUrl: bound.baseUrl,
      boundHost: bound,
    };
  });
  return { ...models, endpoints };
}

/**
 * Binds remote endpoints of a `bench run --config` file to the hosts registered
 * in the operator's profile config. Baseline endpoints remain in-process; every
 * remote endpoint must match a registered host by id, kind, exact base URL,
 * boundary, and allowlisted `extract` models, and receives headers only from
 * the registry's `boundHeaders`.
 */
export function bindBenchToProfile(
  config: BenchModelsConfig,
  profile: ValidProfile
): BenchModelsConfig {
  if (config.boundary !== profile.config.boundary)
    throw new TypeError(
      `Invalid bench config: boundary ${config.boundary} does not match the profile config's ${profile.config.boundary}`
    );
  const endpoints = config.endpoints.map((endpoint) => {
    if ('baseline' in endpoint) return endpoint;
    if (Object.keys(endpoint.headersFromEnv ?? {}).length > 0)
      throw new TypeError(
        'Invalid bench config: headersFromEnv is not accepted in the bench config; headers come only from the profile config host registry'
      );
    const bound = profile.binding.hosts.find(
      ({ host }) =>
        host.id === endpoint.host.id && host.kind === endpoint.host.kind
    );
    if (!bound)
      throw new TypeError(
        `Invalid bench config: ${endpoint.host.id} is not a ${endpoint.host.kind} host registered in the profile config (ttr research node add --register, or clientEndpoints)`
      );
    if (validateEndpointUrl(endpoint.baseUrl) !== bound.baseUrl)
      throw new TypeError(
        `Invalid bench config: ${endpoint.host.id} must use its registered base URL ${bound.baseUrl}`
      );
    for (const model of endpoint.models) {
      if (model.openness !== 'open') continue;
      if (
        !bound.models.some(
          ({ id, purpose }) => id === model.id && purpose === 'extract'
        )
      )
        throw new TypeError(
          `Invalid bench config: ${model.id} (extract) is not allowlisted on ${endpoint.host.id} in the profile config`
        );
    }
    const { headersFromEnv: _ignored, ...rest } = endpoint;
    return {
      ...rest,
      host: bound.host,
      baseUrl: bound.baseUrl,
      boundHost: bound,
    };
  });
  return { ...config, endpoints };
}

/**
 * Expected bytes for each file of a generated dataset, recomputed by running
 * the generator again from the manifest's parameters. The manifest's own
 * hashes are never trusted: only bytes the generator reproduces count.
 */
async function regeneratedHashes(
  root: string,
  denylist: readonly string[]
): Promise<Map<string, string> | null> {
  let manifest: DatasetManifest;
  try {
    manifest = JSON.parse(
      await readFile(join(root, 'manifest.json'), 'utf8')
    ) as DatasetManifest;
  } catch {
    return null;
  }
  try {
    const { files } = await generateDataset({
      scenario: manifest.scenario,
      size: manifest.size,
      seed: manifest.seed,
      denylist,
      ...(manifest.focus ? { focus: manifest.focus } : {}),
    });
    const hashes = new Map<string, string>();
    for (const file of files) hashes.set(file.path, await sha256(file.bytes));
    return hashes;
  } catch {
    return null;
  }
}

/**
 * The real-data fence for model calls to on-prem and GPU node endpoints.
 * Until origin Access, on-prem erasure and race-free ingest reads all exist
 * (`realDataAllowed()`), a run with model endpoints may read only files the
 * generator reproduces byte for byte at the same path. `check` runs on the
 * exact bytes about to be ingested, so a file swapped after the up-front pass
 * is refused too.
 */
export class SyntheticOnlyFence {
  private constructor(
    private readonly expected: Map<string, string> | null,
    private readonly command: string
  ) {}

  static async open(options: {
    root: string;
    files: readonly string[];
    denylist: readonly string[];
    read: (name: string) => Promise<Uint8Array>;
    command?: string;
  }): Promise<SyntheticOnlyFence> {
    const command = options.command ?? 'ingest --models';
    if (realDataAllowed()) return new SyntheticOnlyFence(null, command);
    const expected = await regeneratedHashes(options.root, options.denylist);
    if (!expected)
      throw new TypeError(
        `${realDataRefusal()} ${command} accepts only a dataset generated by ttr research generate, and ${options.root} is not one.`
      );
    const fence = new SyntheticOnlyFence(expected, command);
    for (const name of options.files)
      await fence.check(name, await options.read(name));
    return fence;
  }

  async check(name: string, bytes: Uint8Array): Promise<void> {
    if (!this.expected) return;
    const want = this.expected.get(name);
    if (!want || want !== (await sha256(bytes)))
      throw new TypeError(
        `${realDataRefusal()} ${this.command} accepts only files ttr research generate reproduces byte for byte, and ${name} is not one.`
      );
  }
}
