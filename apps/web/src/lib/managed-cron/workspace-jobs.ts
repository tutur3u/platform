import 'server-only';

import { NextResponse } from 'next/server';
import { listEnabledManagedCronDomains } from './domain-repository';
import {
  assertValidManagedCronSchedule,
  collectManagedCronHeaderSecretNames,
  getNextManagedCronRunAt,
  type ManagedCronHeaderConfig,
  managedCronJobPayloadSchema,
  parseManagedCronHeaderConfig,
  validateManagedCronEndpointUrl,
} from './validation';

type StoredHeaders = { headers_config: unknown };
type StoredCronJob = StoredHeaders & { endpoint_url: string | null };

function storedHeaders(job: StoredHeaders) {
  return parseManagedCronHeaderConfig(
    job.headers_config as ManagedCronHeaderConfig[] | string | null
  );
}

/** Header values are write-only: callers learn that one is set, never what. */
export function hideCronHeaderValues<T extends StoredHeaders>(job: T) {
  return {
    ...job,
    headers_config: storedHeaders(job).map(({ name, secretName, value }) => ({
      name,
      secretName: secretName ?? null,
      hasValue: Boolean(value),
    })),
  };
}

function refuse(message: string, status = 400, details?: unknown) {
  return {
    ok: false as const,
    response: NextResponse.json(
      { message, ...(details ? { details } : {}) },
      { status }
    ),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Puts the stored value back into headers the form sent as unchanged. */
function restoreKeptValues(json: unknown, stored: StoredCronJob | undefined) {
  if (!isRecord(json) || !Array.isArray(json.headers_config))
    return { json, restored: false };

  const values = new Map(
    (stored ? storedHeaders(stored) : []).map((header) => [
      header.name.toLowerCase(),
      header.value,
    ])
  );
  let restored = false;
  const headers = json.headers_config.map((header: unknown) => {
    if (!isRecord(header) || header.keepValue !== true) return header;
    if (header.value || header.secretName) return header;
    const value = values.get(String(header.name ?? '').toLowerCase());
    if (!value) return header;
    restored = true;
    return { ...header, value };
  });
  return { json: { ...json, headers_config: headers }, restored };
}

export async function parseWorkspaceCronJobRequest(
  request: Request,
  {
    canUseSecrets,
    stored,
  }: {
    /** Whether the caller holds manage_workspace_secrets. */
    canUseSecrets: boolean;
    stored?: StoredCronJob;
  }
) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return refuse('Malformed JSON payload');
  }

  const { json, restored } = restoreKeptValues(body, stored);
  const parsed = managedCronJobPayloadSchema.safeParse(json);
  if (!parsed.success) {
    return refuse('Invalid cron job payload', 400, parsed.error.flatten());
  }

  // Naming a workspace secret needs the permission to manage secrets.
  if (
    !canUseSecrets &&
    collectManagedCronHeaderSecretNames(parsed.data.headers_config).length > 0
  ) {
    return refuse(
      'Permission to manage workspace secrets is required to use one in a header',
      403
    );
  }

  try {
    assertValidManagedCronSchedule(parsed.data.schedule);
  } catch {
    return refuse('Invalid cron schedule');
  }

  let endpointUrl: string | null = null;
  if (parsed.data.endpoint_url) {
    const validation = validateManagedCronEndpointUrl(
      parsed.data.endpoint_url,
      await listEnabledManagedCronDomains()
    );
    if (!validation.ok || !validation.url) {
      return refuse(validation.message ?? 'Invalid endpoint URL');
    }
    endpointUrl = validation.url;
  }

  // A saved value belongs to the endpoint it was saved for.
  if (restored && endpointUrl !== (stored?.endpoint_url ?? null)) {
    return refuse('Enter the header values again to change the endpoint URL');
  }

  return {
    ok: true as const,
    payload: {
      active: parsed.data.active,
      dataset_id: parsed.data.dataset_id,
      endpoint_url: endpointUrl,
      headers_config: parsed.data.headers_config,
      http_method: parsed.data.http_method,
      name: parsed.data.name,
      next_run_at: parsed.data.active
        ? getNextManagedCronRunAt(parsed.data.schedule).toISOString()
        : null,
      retry_count: parsed.data.retry_count,
      schedule: parsed.data.schedule,
      timeout_ms: parsed.data.timeout_ms,
    },
  };
}
