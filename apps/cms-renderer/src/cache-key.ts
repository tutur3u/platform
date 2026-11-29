export function cacheRequest({
  origin,
  site,
  path,
  locale,
  version,
  workspaceId,
  epoch,
  deliveryVersion,
  namespace,
}: {
  origin: string;
  site: string;
  path: string;
  locale: string;
  version: string;
  workspaceId: string;
  epoch: string;
  /** Workspace delivery version; any publish changes it and misses the key. */
  deliveryVersion?: string;
  namespace?: string;
}) {
  const key = new URL('/__cms/cache', origin);
  key.search = new URLSearchParams({
    site,
    workspaceId,
    epoch,
    path,
    locale,
    version,
    ...(namespace ? { namespace } : {}),
    ...(deliveryVersion ? { deliveryVersion } : {}),
  }).toString();
  return new Request(key);
}
