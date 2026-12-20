import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { isServerFnRequestUrl } from '@tuturuuu/start-bridge/start/page-location';
import { redirect } from '@/i18n/navigation';

type SearchParams = Record<string, string | string[] | undefined>;

function rawSearchFromUrl(url: string): string {
  const queryStart = url.indexOf('?');
  if (queryStart === -1) return '';
  const hashStart = url.indexOf('#', queryStart);
  return hashStart === -1
    ? url.slice(queryStart)
    : url.slice(queryStart, hashStart);
}

function isServerFnTransportUrl(url: string, appBase?: string): boolean {
  try {
    return isServerFnRequestUrl(url, { appBase });
  } catch {
    return true;
  }
}

function serializeFallbackSearch(params: SearchParams): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    const encodedKey = encodeURIComponent(key);
    if (Array.isArray(value)) {
      for (const item of value) {
        parts.push(`${encodedKey}=${encodeURIComponent(item)}`);
      }
    } else if (value !== undefined) {
      parts.push(`${encodedKey}=${encodeURIComponent(value)}`);
    }
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

export default async function IndexPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<SearchParams>;
}) {
  const [{ locale }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve<SearchParams>({}),
  ]);

  const bridgeRequest = maybeBridgeRequest();
  const search =
    bridgeRequest &&
    !isServerFnTransportUrl(bridgeRequest.request.url, bridgeRequest.appBase)
      ? rawSearchFromUrl(bridgeRequest.request.url)
      : serializeFallbackSearch(resolvedSearchParams);

  redirect({ href: search ? `/demo${search}` : '/demo', locale });
}
