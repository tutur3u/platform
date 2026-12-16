import { getCloudflareContext } from '@/runtime/cloudflare-context';

export async function bindings() {
  const { env } = await getCloudflareContext({ async: true });
  return {
    db: env.LETTIN_DB.withSession('first-primary'),
    media: env.LETTIN_MEDIA,
  };
}
