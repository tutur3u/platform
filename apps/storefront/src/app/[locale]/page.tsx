import { maybeBridgeRequest } from '@tuturuuu/start-bridge/request-context/reader';
import { redirect } from '@/i18n/navigation';

type SearchParams = Record<string, string | string[] | undefined>;

/** Extracts the exact raw `?query` portion of a request URL without reordering or re-encoding. */
function rawSearchFromRequestUrl(url: string | undefined): string {
  if (!url) return '';
  const withoutHash = url.split('#', 1)[0] ?? '';
  const question = withoutHash.indexOf('?');
  return question >= 0 ? withoutHash.slice(question) : '';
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
  let search = rawSearchFromRequestUrl(bridgeRequest?.request.url);
  if (!search && !bridgeRequest) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(resolvedSearchParams)) {
      if (Array.isArray(value)) {
        for (const item of value) query.append(key, item);
      } else if (value !== undefined) {
        query.append(key, value);
      }
    }
    const serialized = query.toString();
    search = serialized ? `?${serialized}` : '';
  }

  redirect({ href: search ? `/demo${search}` : '/demo', locale });
}
