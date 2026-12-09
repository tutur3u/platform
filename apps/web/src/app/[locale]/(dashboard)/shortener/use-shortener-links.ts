'use client';

import {
  type InfiniteData,
  type UseInfiniteQueryResult,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  type CreateShortenerLinkInput,
  createShortenerLink,
  deleteShortenerLink,
  getShortenerLinkStats,
  listShortenerLinks,
  type ShortenerLinkPage,
  type UpdateShortenerLinkInput,
  updateShortenerLink,
} from '@tuturuuu/internal-api/shortener-manager';

export const SHORT_LINK_ORIGIN = 'https://ttr.gg';
const linksKey = ['platform-shortener', 'links'] as const;

export function shortLinkUrl(slug: string) {
  return `${SHORT_LINK_ORIGIN}/${slug}`;
}

/** Manager error codes that have their own message; others are generic. */
const KNOWN_ERRORS = [
  'slug_taken',
  'force_protected_required',
  'concurrent_change',
  'invalid_input',
  'forbidden',
  'not_found',
] as const;
export type ShortenerErrorCode = (typeof KNOWN_ERRORS)[number] | 'unavailable';

export function shortenerErrorCode(error: unknown): ShortenerErrorCode {
  const message = error instanceof InternalApiError ? error.message : '';
  return (KNOWN_ERRORS as readonly string[]).includes(message)
    ? (message as ShortenerErrorCode)
    : 'unavailable';
}

// The seed covers only the unfiltered search, so a filtered search can still
// be pending; the explicit result type keeps that state in the union.
export function useShortenerLinks(
  search: string,
  initialPage: ShortenerLinkPage | null
): UseInfiniteQueryResult<InfiniteData<ShortenerLinkPage>, Error> {
  return useInfiniteQuery({
    queryKey: [...linksKey, search],
    queryFn: ({ pageParam }) =>
      listShortenerLinks({ search, after: pageParam ?? undefined }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    // The server render seeds the unfiltered first page.
    initialData:
      search === '' && initialPage
        ? { pages: [initialPage], pageParams: [null] }
        : undefined,
    staleTime: 30_000,
  });
}

export function useShortenerLinkStats(slug: string, enabled: boolean) {
  return useQuery({
    queryKey: ['platform-shortener', 'stats', slug],
    queryFn: () => getShortenerLinkStats(slug),
    enabled,
  });
}

function useInvalidateLinks() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: linksKey });
}

export function useCreateShortenerLink() {
  const invalidate = useInvalidateLinks();
  return useMutation({
    mutationFn: (input: CreateShortenerLinkInput) => createShortenerLink(input),
    onSuccess: invalidate,
  });
}

export function useUpdateShortenerLink() {
  const invalidate = useInvalidateLinks();
  return useMutation({
    mutationFn: ({
      slug,
      input,
    }: {
      slug: string;
      input: UpdateShortenerLinkInput;
    }) => updateShortenerLink(slug, input),
    onSuccess: invalidate,
  });
}

export function useDeleteShortenerLink() {
  const invalidate = useInvalidateLinks();
  return useMutation({
    mutationFn: ({
      slug,
      forceProtected,
    }: {
      slug: string;
      forceProtected: boolean;
    }) => deleteShortenerLink(slug, { forceProtected }),
    onSuccess: invalidate,
  });
}
