import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import {
  currentPageSearch,
  rawSearchFromHref,
  rawSearchFromSearchParams,
} from '@tuturuuu/start-bridge/start/page-params';
import { redirect } from '@/i18n/navigation';

type SearchParams = Record<string, string | string[] | undefined>;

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

  const carriedSearch =
    rawSearchFromSearchParams(resolvedSearchParams) ?? currentPageSearch();
  let search: string;
  if (carriedSearch !== undefined) {
    search = carriedSearch;
  } else {
    const bridgeRequest = maybeBridgeRequest();
    search = bridgeRequest
      ? rawSearchFromHref(bridgeRequest.request.url)
      : serializeFallbackSearch(resolvedSearchParams);
  }

  redirect({ href: search ? `/demo${search}` : '/demo', locale });
}
