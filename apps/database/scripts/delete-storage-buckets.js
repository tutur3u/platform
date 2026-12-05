#!/usr/bin/env node

/**
 * Deletes storage buckets that are created by migrations.
 * This must run BEFORE `supabase db reset --remote=<project-ref>` to prevent
 * migration failures when buckets already exist.
 *
 * Uses the Supabase Storage Admin API with the service_role key.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PROJECT_REF_PATH = resolve(__dirname, '../supabase/.temp/project-ref');
const ENV_CANDIDATE_FILES = [
  ['apps/web/.env.local', resolve(__dirname, '../../web/.env.local')],
  ['apps/teach/.env.local', resolve(__dirname, '../../teach/.env.local')],
  ['apps/.env.local', resolve(__dirname, '../../.env.local')],
  ['.env.local', resolve(__dirname, '../../../.env.local')],
];

// Buckets created by migrations that must be deleted before reset
const BUCKETS_TO_DELETE = [
  'avatars',
  'support_inquiries',
  'time_tracking_requests',
];

export const SUPABASE_PROJECT_REF_PATTERN = /^[a-z0-9]{20}$/u;

export function parseProjectRef(rawProjectRef) {
  const projectRef = rawProjectRef.trim();

  if (!projectRef) {
    return {
      message: 'Supabase project ref must not be empty.',
      ok: false,
    };
  }

  if (!SUPABASE_PROJECT_REF_PATTERN.test(projectRef)) {
    return {
      message:
        'Supabase project ref must be exactly 20 lowercase letters or digits.',
      ok: false,
    };
  }

  return {
    ok: true,
    projectRef,
  };
}

export function buildSupabaseStorageAdminUrl(projectRef, storagePath) {
  const parsedProjectRef = parseProjectRef(projectRef);

  if (!parsedProjectRef.ok) {
    throw new Error(parsedProjectRef.message);
  }

  return new URL(
    `/storage/v1/${storagePath.replace(/^\/+/u, '')}`,
    `https://${parsedProjectRef.projectRef}.supabase.co`
  ).toString();
}

export function readProjectRef() {
  try {
    const parsedProjectRef = parseProjectRef(
      readFileSync(PROJECT_REF_PATH, 'utf-8')
    );

    if (!parsedProjectRef.ok) {
      console.error('\n❌ Error: Invalid Supabase project-ref file');
      console.error(`   Path: ${PROJECT_REF_PATH}`);
      console.error(`   ${parsedProjectRef.message}\n`);
      process.exit(1);
    }

    return parsedProjectRef.projectRef;
  } catch (error) {
    console.error('\n❌ Error: Could not read project-ref file');
    console.error(`   Path: ${PROJECT_REF_PATH}`);
    console.error(`   ${error.message}\n`);
    process.exit(1);
  }
}

function readEnvValueFromFile(filePath, key) {
  try {
    const content = readFileSync(filePath, 'utf-8');
    const match = content.match(
      new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, 'm')
    );

    return match ? normalizeEnvValue(match[1]) : null;
  } catch {
    return null;
  }
}

function normalizeEnvValue(rawValue) {
  const value = rawValue.trim();
  const quotedValue = value.match(/^(['"])(.*?)\1\s*(?:#.*)?$/);

  if (quotedValue) {
    return quotedValue[2].trim();
  }

  return value.replace(/\s+#.*$/, '').trim();
}

function getEnvServiceRoleKey() {
  return (
    process.env.SUPABASE_SERVICE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    ENV_CANDIDATE_FILES.flatMap(([, filePath]) => [
      readEnvValueFromFile(filePath, 'SUPABASE_SERVICE_KEY'),
      readEnvValueFromFile(filePath, 'SUPABASE_SECRET_KEY'),
      readEnvValueFromFile(filePath, 'SUPABASE_SERVICE_ROLE_KEY'),
    ]).find(Boolean) ||
    null
  );
}

function getServiceRoleKey(projectRef) {
  const envServiceRoleKey = getEnvServiceRoleKey();

  if (envServiceRoleKey) {
    return envServiceRoleKey;
  }

  try {
    const output = execFileSync(
      'bun',
      [
        'supabase',
        'projects',
        'api-keys',
        '--project-ref',
        projectRef,
        '--output',
        'json',
      ],
      { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    );

    const keys = JSON.parse(output);

    const serviceRole = keys.find((k) => k.name === 'service_role');
    if (!serviceRole) {
      throw new Error('service_role key not found in API keys response');
    }

    return serviceRole.api_key;
  } catch (error) {
    console.error('\n❌ Error: Could not retrieve service role key');
    console.error(
      `   Set SUPABASE_SERVICE_KEY, SUPABASE_SECRET_KEY, or SUPABASE_SERVICE_ROLE_KEY in your shell or one of: ${ENV_CANDIDATE_FILES.map(([label]) => label).join(', ')}.`
    );
    console.error(`   ${error.message}\n`);
    process.exit(1);
  }
}

export async function emptyBucket(projectRef, serviceRoleKey, bucketId) {
  const url = buildSupabaseStorageAdminUrl(
    projectRef,
    `bucket/${encodeURIComponent(bucketId)}/empty`
  );
  return fetch(url, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
}

export async function deleteBucket(projectRef, serviceRoleKey, bucketId) {
  const url = buildSupabaseStorageAdminUrl(
    projectRef,
    `bucket/${encodeURIComponent(bucketId)}`
  );
  return fetch(url, {
    method: 'DELETE',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });
}

function isServiceRoleKey(key) {
  if (/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) return true;
  const jwt = /^[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+$/.exec(key);
  if (!jwt) return false;
  try {
    return (
      JSON.parse(Buffer.from(jwt[1], 'base64url').toString('utf8'))?.role ===
      'service_role'
    );
  } catch {
    return false;
  }
}

async function isMissingBucket(response, serviceRole) {
  if (response.status === 404) return true;
  if (response.status !== 400 || !serviceRole) return false;
  const body = await response.json().catch(() => null);
  return (
    body?.code === 'NoSuchBucket' ||
    (body?.code === undefined &&
      body?.statusCode === '404' &&
      body?.error === 'Bucket not found' &&
      body?.message === 'Bucket not found')
  );
}

export async function main(args = process.argv.slice(2)) {
  const requested =
    args.length === 2 && args[0] === '--project-ref'
      ? parseProjectRef(args[1])
      : { ok: false };
  if (!requested.ok) {
    throw new Error(
      'Storage cleanup requires an explicit valid --project-ref.'
    );
  }
  const { projectRef } = requested;
  if (readProjectRef() !== projectRef) {
    throw new Error(
      'Storage cleanup stopped because the linked project changed.'
    );
  }

  console.log('\n🗑️  Deleting storage buckets before reset...\n');

  const serviceRoleKey = getServiceRoleKey(projectRef);
  const serviceRole = isServiceRoleKey(serviceRoleKey);

  for (const bucketId of BUCKETS_TO_DELETE) {
    process.stdout.write(`   ${bucketId}... `);

    const emptyRes = await emptyBucket(projectRef, serviceRoleKey, bucketId);
    if (await isMissingBucket(emptyRes, serviceRole)) {
      console.log('⏭️  not found (skipped)');
      continue;
    }
    if (!emptyRes.ok) {
      throw new Error(
        `Storage cleanup could not empty ${bucketId} (HTTP ${emptyRes.status}).`
      );
    }

    const deleteRes = await deleteBucket(projectRef, serviceRoleKey, bucketId);
    if (!deleteRes.ok && !(await isMissingBucket(deleteRes, serviceRole))) {
      throw new Error(
        `Storage cleanup could not delete ${bucketId} (HTTP ${deleteRes.status}).`
      );
    }
    console.log(deleteRes.ok ? '✅ deleted' : '⏭️  not found (skipped)');
  }

  console.log('\n✅ Storage bucket cleanup complete.\n');
}

if (process.argv[1] && resolve(process.argv[1]) === __filename) {
  await main();
}
