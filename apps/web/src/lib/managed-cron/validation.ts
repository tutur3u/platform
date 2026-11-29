import 'server-only';

import net from 'node:net';
import {
  isBlockedLocalHostname,
  isIpLiteral,
  isPrivateOrReservedIp,
  normalizeHostname,
} from '@tuturuuu/utils/public-url-policy';
import parser from 'cron-parser';
import { z } from 'zod';

export const MANAGED_CRON_DEFAULT_TIMEOUT_MS = 15_000;
export const MANAGED_CRON_DEFAULT_TIMEZONE = 'UTC';
export const MANAGED_CRON_MAX_RESPONSE_CHARS = 12_000;
export const MANAGED_CRON_USER_AGENT = 'Tuturuuu-Managed-Cron/1.0';

export const MANAGED_CRON_HTTP_METHODS = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
] as const;

export type ManagedCronHttpMethod = (typeof MANAGED_CRON_HTTP_METHODS)[number];

export interface ManagedCronHeaderConfig {
  name: string;
  secretName?: string | null;
  value?: string | null;
}

export interface ManagedCronEndpointValidationResult {
  hostname?: string;
  message?: string;
  ok: boolean;
  url?: string;
}

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const SECRET_NAME_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/u;
const DOMAIN_LABEL_PATTERN = /^(?!-)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u;
const FORBIDDEN_MANAGED_HEADERS = new Set([
  'connection',
  'content-length',
  'cookie',
  'host',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function emptyStringToNull(value: unknown) {
  return typeof value === 'string' && value.trim() === '' ? null : value;
}

export const managedCronHeaderConfigSchema = z
  .array(
    z
      .object({
        name: z.string().trim().min(1).max(128).regex(HEADER_NAME_PATTERN),
        secretName: z
          .preprocess(
            emptyStringToNull,
            z.string().trim().regex(SECRET_NAME_PATTERN).nullable().optional()
          )
          .default(null),
        value: z
          .preprocess(
            emptyStringToNull,
            z.string().max(4096).nullable().optional()
          )
          .default(null),
      })
      .superRefine((header, context) => {
        const lowerName = header.name.toLowerCase();
        if (FORBIDDEN_MANAGED_HEADERS.has(lowerName)) {
          context.addIssue({
            code: 'custom',
            message: `Header ${header.name} cannot be managed by cron jobs.`,
            path: ['name'],
          });
        }

        if (!header.secretName && !header.value) {
          context.addIssue({
            code: 'custom',
            message: 'Provide a static value or a workspace secret name.',
          });
        }
      })
  )
  .max(20)
  .default([]);

export const managedCronJobPayloadSchema = z.object({
  active: z.boolean().default(true),
  dataset_id: z
    .preprocess(emptyStringToNull, z.string().uuid().nullable().optional())
    .default(null),
  endpoint_url: z
    .preprocess(
      emptyStringToNull,
      z.string().trim().url().nullable().optional()
    )
    .default(null),
  headers_config: managedCronHeaderConfigSchema,
  http_method: z.enum(MANAGED_CRON_HTTP_METHODS).default('GET'),
  name: z.string().trim().min(1).max(200),
  retry_count: z.coerce.number().int().min(0).max(3).default(0),
  schedule: z.string().trim().min(1).max(120),
  timeout_ms: z.coerce
    .number()
    .int()
    .min(1000)
    .max(60000)
    .default(MANAGED_CRON_DEFAULT_TIMEOUT_MS),
});

export type ManagedCronJobPayload = z.infer<typeof managedCronJobPayloadSchema>;

export function getNextManagedCronRunAt(
  schedule: string,
  currentDate: Date = new Date(),
  timezone = MANAGED_CRON_DEFAULT_TIMEZONE
) {
  const interval = parser.parse(schedule, {
    currentDate,
    tz: normalizeManagedCronTimezone(timezone),
  });
  return interval.next().toDate();
}

export function assertValidManagedCronSchedule(
  schedule: string,
  timezone = MANAGED_CRON_DEFAULT_TIMEZONE
) {
  getNextManagedCronRunAt(schedule, new Date(), timezone);
}

export function normalizeManagedCronTimezone(value: string | null | undefined) {
  const timezone = value?.trim() || MANAGED_CRON_DEFAULT_TIMEZONE;

  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    throw new Error('Invalid managed cron timezone.');
  }
}

export function normalizeManagedCronDomain(input: string) {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) {
    throw new Error('Domain is required');
  }

  let domain = trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed)) {
    domain = new URL(trimmed).hostname.toLowerCase();
  }

  domain = domain.replace(/\.$/u, '');

  if (
    !domain ||
    domain.includes('*') ||
    domain.includes('/') ||
    domain.length > 253
  ) {
    throw new Error('Invalid domain');
  }

  if (
    isIpLiteral(domain) ||
    net.isIP(domain) !== 0 ||
    isBlockedHostname(domain)
  ) {
    throw new Error('Managed cron domains must be public hostnames');
  }

  const labels = domain.split('.');
  if (
    labels.length < 2 ||
    labels.some((label) => !DOMAIN_LABEL_PATTERN.test(label))
  ) {
    throw new Error('Invalid domain');
  }

  return domain;
}

export function isHostnameAllowedByManagedCronDomain(
  hostname: string,
  domain: string
) {
  const normalizedHostname = hostname.toLowerCase().replace(/\.$/u, '');
  const normalizedDomain = domain.toLowerCase().replace(/\.$/u, '');

  return (
    normalizedHostname === normalizedDomain ||
    normalizedHostname.endsWith(`.${normalizedDomain}`)
  );
}

export function validateManagedCronEndpointUrl(
  value: string,
  allowedDomains: string[]
): ManagedCronEndpointValidationResult {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, message: 'Endpoint URL is invalid.' };
  }

  if (url.protocol !== 'https:') {
    return { ok: false, message: 'Endpoint URL must use HTTPS.' };
  }

  if (url.username || url.password) {
    return { ok: false, message: 'Endpoint URL cannot include credentials.' };
  }

  if (url.port === '0') {
    return { ok: false, message: 'Endpoint URL port is invalid.' };
  }

  const hostname = normalizeHostname(url.hostname);
  if (
    isIpLiteral(url.hostname) ||
    net.isIP(hostname) !== 0 ||
    isBlockedHostname(hostname)
  ) {
    return {
      ok: false,
      message: 'Endpoint URL must use a public whitelisted hostname.',
    };
  }

  const whitelisted = allowedDomains.some((domain) =>
    isHostnameAllowedByManagedCronDomain(hostname, domain)
  );

  if (!whitelisted) {
    return {
      hostname,
      ok: false,
      message: 'Endpoint hostname is not whitelisted for managed cron.',
    };
  }

  url.hash = '';

  return {
    hostname,
    ok: true,
    url: url.toString(),
  };
}

export function collectManagedCronHeaderSecretNames(
  headers: ManagedCronHeaderConfig[]
) {
  return [
    ...new Set(
      headers
        .map((header) => header.secretName?.trim())
        .filter((name): name is string => Boolean(name))
    ),
  ];
}

export function resolveManagedCronRequestHeaders({
  config,
  secrets,
}: {
  config: ManagedCronHeaderConfig[];
  secrets: Map<string, string>;
}) {
  const headers = new Headers();
  headers.set('User-Agent', MANAGED_CRON_USER_AGENT);

  for (const header of config) {
    const value = header.secretName
      ? secrets.get(header.secretName)
      : header.value;

    if (header.secretName && value === undefined) {
      throw new Error(`Missing workspace secret ${header.secretName}`);
    }

    if (value !== undefined && value !== null) {
      headers.set(header.name, value);
    }
  }

  return headers;
}

function isBlockedHostname(hostname: string) {
  return (
    isBlockedLocalHostname(hostname) ||
    isPrivateOrReservedIp(hostname, { allowMappedPublicIpv4: true })
  );
}

export function parseManagedCronHeaderConfig(
  value: ManagedCronHeaderConfig[] | string | null
): ManagedCronHeaderConfig[] {
  if (Array.isArray(value)) return value;
  if (!value) return [];

  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as ManagedCronHeaderConfig[]) : [];
  } catch {
    return [];
  }
}
