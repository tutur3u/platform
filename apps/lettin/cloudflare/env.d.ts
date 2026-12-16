// Native Cloudflare Worker binding declarations for tsconfig.cloudflare.json.
interface CloudflareEnv {
  ASSETS: Fetcher;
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
