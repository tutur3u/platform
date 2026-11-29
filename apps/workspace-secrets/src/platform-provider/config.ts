export const googleOAuthTokenUrl = 'https://oauth2.googleapis.com/token';

export const vertexLocations = [
  'global',
  'us-central1',
  'us-east4',
  'europe-west1',
  'europe-west4',
  'asia-northeast1',
] as const;

type VertexLocation = (typeof vertexLocations)[number];

export const apiKeyProviders = [
  'google_ai_studio',
  'openai',
  'anthropic',
] as const;

export type ApiKeyProvider = (typeof apiKeyProviders)[number];
export type CredentialProvider = ApiKeyProvider | 'google_vertex';

export type VertexCredential = {
  provider: 'google_vertex';
  projectId: string;
  location: VertexLocation;
  serviceAccountEmail: string;
  privateKey: string;
};

export type ProviderCredential =
  | { provider: ApiKeyProvider; apiKey: string }
  | VertexCredential;

const visibleAscii = /^[!-~]+$/u;
const projectIdFormat = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;
const serviceAccountFormat =
  /^[a-z0-9][a-z0-9._-]{0,126}@[a-z0-9.-]+\.iam\.gserviceaccount\.com$/u;
const privateKeyFormat =
  /^-----BEGIN PRIVATE KEY-----\r?\n(?:[A-Za-z0-9+/]+={0,2}\r?\n)+-----END PRIVATE KEY-----\r?\n?$/u;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function isApiKeyProvider(value: unknown): value is ApiKeyProvider {
  return apiKeyProviders.some((provider) => provider === value);
}

function isVertexLocation(value: unknown): value is VertexLocation {
  return vertexLocations.some((location) => location === value);
}

/** Project, location and service account are sealed together as one value. */
export function parseProviderCredential(
  value: unknown
): ProviderCredential | null {
  const input = record(value);
  if (!input) return null;
  if (isApiKeyProvider(input.provider)) {
    const apiKey = input.apiKey;
    return typeof apiKey === 'string' &&
      apiKey.length <= 4096 &&
      visibleAscii.test(apiKey)
      ? { provider: input.provider, apiKey }
      : null;
  }
  if (input.provider !== 'google_vertex') return null;

  const serviceAccount = record(input.serviceAccount);
  if (
    !serviceAccount ||
    serviceAccount.type !== 'service_account' ||
    typeof input.projectId !== 'string' ||
    !projectIdFormat.test(input.projectId) ||
    serviceAccount.project_id !== input.projectId ||
    !isVertexLocation(input.location) ||
    serviceAccount.token_uri !== googleOAuthTokenUrl ||
    (serviceAccount.universe_domain !== undefined &&
      serviceAccount.universe_domain !== 'googleapis.com') ||
    typeof serviceAccount.client_email !== 'string' ||
    serviceAccount.client_email.length > 254 ||
    !serviceAccountFormat.test(serviceAccount.client_email) ||
    typeof serviceAccount.private_key !== 'string' ||
    serviceAccount.private_key.length > 8192 ||
    !privateKeyFormat.test(serviceAccount.private_key)
  ) {
    return null;
  }

  return {
    provider: 'google_vertex',
    projectId: input.projectId,
    location: input.location,
    serviceAccountEmail: serviceAccount.client_email,
    privateKey: serviceAccount.private_key,
  };
}
