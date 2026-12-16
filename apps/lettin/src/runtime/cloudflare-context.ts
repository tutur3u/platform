import { getCloudflareContext as bridgeCloudflareContext } from '@tuturuuu/start-bridge/next/cloudflare-context';

export interface LettinCloudflareEnv {
  ASSETS?: Fetcher;
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  LETTIN_DB: D1Database;
  LETTIN_MEDIA: R2Bucket;
  NEXT_PUBLIC_APP_URL?: string;
  NEXT_PUBLIC_WEB_APP_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  TUTURUUU_NOINDEX?: string;
}

export interface LettinCloudflareContext {
  env: LettinCloudflareEnv;
  ctx: { waitUntil(work: Promise<unknown>): void };
}

/** Typed start-bridge Cloudflare context accessor for Lettin. */
export function getCloudflareContext(options: {
  async: true;
}): Promise<LettinCloudflareContext>;
export function getCloudflareContext(options?: {
  async?: false;
}): LettinCloudflareContext;
export function getCloudflareContext(options?: {
  async?: boolean;
}): LettinCloudflareContext | Promise<LettinCloudflareContext>;
export function getCloudflareContext(options?: { async?: boolean }) {
  return bridgeCloudflareContext<
    LettinCloudflareEnv,
    { waitUntil(work: Promise<unknown>): void }
  >(options);
}
