import 'server-only';

import { getSecrets } from '@tuturuuu/utils/workspace-helper';
import {
  DRIVE_R2_ACCESS_KEY_ID_SECRET,
  DRIVE_R2_BUCKET_SECRET,
  DRIVE_R2_ENDPOINT_SECRET,
  DRIVE_R2_SECRET_ACCESS_KEY_SECRET,
  DRIVE_STORAGE_PROVIDER_SECRET,
  WORKSPACE_STORAGE_PROVIDER_OPTIONS,
  WORKSPACE_STORAGE_PROVIDER_R2,
  WORKSPACE_STORAGE_PROVIDER_SUPABASE,
  type WorkspaceStorageProvider,
} from './workspace-storage-config';
import {
  createWorkspaceStorageSecretsMap,
  DRIVE_R2_CREDENTIAL_SECRET_NAMES,
  revealWorkspaceStorageCredentials,
} from './workspace-storage-credentials';
import type {
  ResolvedWorkspaceStorageConfig,
  WorkspaceStorageResolvedProvider,
} from './workspace-storage-provider-types';

function configuredStorageProvider(value: string | undefined) {
  const normalized = value?.trim().toLowerCase();
  return WORKSPACE_STORAGE_PROVIDER_OPTIONS.find(
    (provider) => provider === normalized
  );
}

export function parseWorkspaceStorageProvider(
  value?: string
): WorkspaceStorageProvider {
  return (
    configuredStorageProvider(value) ?? WORKSPACE_STORAGE_PROVIDER_SUPABASE
  );
}

export const WORKSPACE_STORAGE_PROVIDER_SECRET_NAMES = [
  DRIVE_STORAGE_PROVIDER_SECRET,
  DRIVE_R2_BUCKET_SECRET,
  DRIVE_R2_ENDPOINT_SECRET,
  ...DRIVE_R2_CREDENTIAL_SECRET_NAMES,
] as const;

async function readR2Config(wsId: string, configMap: Map<string, string>) {
  const secrets = await revealWorkspaceStorageCredentials(
    wsId,
    configMap,
    DRIVE_R2_CREDENTIAL_SECRET_NAMES
  );
  return {
    bucket: secrets.get(DRIVE_R2_BUCKET_SECRET)?.trim(),
    endpoint: secrets.get(DRIVE_R2_ENDPOINT_SECRET)?.trim(),
    accessKeyId: secrets.get(DRIVE_R2_ACCESS_KEY_ID_SECRET)?.trim(),
    secretAccessKey: secrets.get(DRIVE_R2_SECRET_ACCESS_KEY_SECRET)?.trim(),
  };
}

export async function getWorkspaceStorageProviderStatus(
  wsId: string,
  configMap: Map<string, string>
) {
  const providerValue = configMap.get(DRIVE_STORAGE_PROVIDER_SECRET);
  const configuredProvider = configuredStorageProvider(providerValue) ?? null;
  const { bucket, endpoint, accessKeyId, secretAccessKey } = await readR2Config(
    wsId,
    configMap
  );
  const readiness = {
    [DRIVE_STORAGE_PROVIDER_SECRET]: Boolean(providerValue?.trim()),
    [DRIVE_R2_BUCKET_SECRET]: Boolean(bucket),
    [DRIVE_R2_ENDPOINT_SECRET]: Boolean(endpoint),
    [DRIVE_R2_ACCESS_KEY_ID_SECRET]: Boolean(accessKeyId),
    [DRIVE_R2_SECRET_ACCESS_KEY_SECRET]: Boolean(secretAccessKey),
  };
  const r2Ready = Boolean(bucket && endpoint && accessKeyId && secretAccessKey);
  const r2Selected = configuredProvider === WORKSPACE_STORAGE_PROVIDER_R2;

  return {
    configuredProvider,
    activeProvider:
      r2Selected && r2Ready
        ? WORKSPACE_STORAGE_PROVIDER_R2
        : WORKSPACE_STORAGE_PROVIDER_SUPABASE,
    activeProviderMisconfigured:
      (readiness[DRIVE_STORAGE_PROVIDER_SECRET] && !configuredProvider) ||
      (r2Selected && !r2Ready),
    r2Ready,
    readiness,
  };
}

export async function resolveWorkspaceStorageConfigForProvider(
  wsId: string,
  configMap: Map<string, string>,
  provider: WorkspaceStorageProvider
): Promise<ResolvedWorkspaceStorageConfig> {
  if (provider !== WORKSPACE_STORAGE_PROVIDER_R2) {
    return {
      provider: WORKSPACE_STORAGE_PROVIDER_SUPABASE,
      misconfigured: false,
    };
  }

  const { bucket, endpoint, accessKeyId, secretAccessKey } = await readR2Config(
    wsId,
    configMap
  );

  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
    console.warn(
      `[workspace-storage] Incomplete R2 configuration for workspace ${wsId}. Falling back to Supabase storage.`
    );

    return {
      provider: WORKSPACE_STORAGE_PROVIDER_SUPABASE,
      misconfigured: true,
    };
  }

  return {
    provider: WORKSPACE_STORAGE_PROVIDER_R2,
    misconfigured: false,
    bucket,
    endpoint,
    accessKeyId,
    secretAccessKey,
  };
}

export async function resolveWorkspaceStorageConfig(
  wsId: string
): Promise<ResolvedWorkspaceStorageConfig> {
  const secretMap = createWorkspaceStorageSecretsMap(
    await getSecrets({ wsId, forceAdmin: true })
  );
  const provider = parseWorkspaceStorageProvider(
    secretMap.get(DRIVE_STORAGE_PROVIDER_SECRET)
  );

  return resolveWorkspaceStorageConfigForProvider(wsId, secretMap, provider);
}

export async function resolveWorkspaceStorageProvider(
  wsId: string
): Promise<WorkspaceStorageResolvedProvider> {
  const config = await resolveWorkspaceStorageConfig(wsId);
  return {
    provider: config.provider,
    misconfigured: config.misconfigured,
  };
}

export async function resolveWorkspaceStorageBackendConfig(
  wsId: string,
  provider: WorkspaceStorageProvider
): Promise<ResolvedWorkspaceStorageConfig> {
  return resolveWorkspaceStorageConfigForProvider(
    wsId,
    createWorkspaceStorageSecretsMap(
      await getSecrets({ wsId, forceAdmin: true })
    ),
    provider
  );
}
