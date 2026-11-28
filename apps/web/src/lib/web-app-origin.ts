import { BASE_URL } from '@/constants/common';

const isDev = process.env.NODE_ENV !== 'production';
const NEXT_PUBLIC_ENV_PREFIX = 'NEXT_PUBLIC';
export function getRuntimePublicEnvValue(name: string) {
  return process.env[`${NEXT_PUBLIC_ENV_PREFIX}_${name}`];
}
function resolveConfiguredOrigin(value?: string) {
  if (!value) {
    return null;
  }
  const [firstValue] = value
    .split(/[,\n]/u)
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (!firstValue) {
    return null;
  }
  const normalized = /^[a-z]+:\/\//iu.test(firstValue)
    ? firstValue
    : `https://${firstValue}`;
  try {
    return new URL(normalized).origin;
  } catch {
    return null;
  }
}

export const WEB_APP_URL = isDev
  ? BASE_URL
  : resolveConfiguredOrigin(process.env.WEB_APP_URL) ||
    resolveConfiguredOrigin(getRuntimePublicEnvValue('WEB_APP_URL')) ||
    resolveConfiguredOrigin(getRuntimePublicEnvValue('APP_URL')) ||
    resolveConfiguredOrigin(process.env.COOLIFY_URL) ||
    resolveConfiguredOrigin(process.env.COOLIFY_FQDN) ||
    'https://tuturuuu.com';
