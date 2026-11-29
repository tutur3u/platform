import { withPlatformAdmin } from '@/lib/platform-admin-api';

export { platformAdminResponse as catalogResponse } from '@/lib/platform-admin-api';

export function withCatalogAdmin(
  handle: Parameters<typeof withPlatformAdmin>[0]
) {
  return withPlatformAdmin(handle, { operation: 'model_catalog' });
}
