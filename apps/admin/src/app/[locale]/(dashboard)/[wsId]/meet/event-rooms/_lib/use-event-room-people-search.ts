'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import {
  MEET_EVENT_ROOM_PEOPLE_QUERY_MAX,
  MEET_EVENT_ROOM_PEOPLE_QUERY_MIN,
  type MeetEventRoomPerson,
  meetEventRoomErrorCode,
  searchMeetEventRoomPeople,
} from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { parseAccountIds } from './event-room-form-schema';
import { EVENT_ROOMS_QUERY_KEY } from './event-room-queries';

export const PEOPLE_SEARCH_DEBOUNCE_MS = 300;
const PERSON_KEY = [...EVENT_ROOMS_QUERY_KEY, 'person'] as const;
const FORBIDDEN_TEXT = /[*\p{Cc}]/u;

export type PeopleSearchState =
  | { kind: 'short' }
  | { kind: 'invalid' }
  | { kind: 'ids'; ids: string[] }
  | { kind: 'loading' }
  | { kind: 'rate_limited'; retryAfter: number | null }
  | { kind: 'error' }
  | { kind: 'empty' }
  | { kind: 'results'; people: MeetEventRoomPerson[] };

/** Classifies trimmed picker input before any request is considered. */
export function classifyPeopleInput(text: string) {
  if (!text) return { kind: 'short' } as const;
  const { ids, rejected } = parseAccountIds(text);
  if (ids.length > 0 && rejected.length === 0) {
    return { kind: 'ids', ids } as const;
  }
  if (text.length < MEET_EVENT_ROOM_PEOPLE_QUERY_MIN) {
    return { kind: 'short' } as const;
  }
  if (
    text.length > MEET_EVENT_ROOM_PEOPLE_QUERY_MAX ||
    FORBIDDEN_TEXT.test(text)
  ) {
    return { kind: 'invalid' } as const;
  }
  return { kind: 'search', query: text } as const;
}

/**
 * Debounced account lookup for the host, co-host and allowlist fields. Input
 * shorter than the API minimum, pasted account IDs and text the API would
 * reject never send a request. Rate-limit and permission failures are not
 * retried.
 */
export function useEventRoomPeopleSearch(
  input: string,
  open: boolean
): PeopleSearchState {
  const trimmed = input.trim();
  const [debounced] = useDebounce(trimmed, PEOPLE_SEARCH_DEBOUNCE_MS);
  const settled = classifyPeopleInput(debounced);
  const query = settled.kind === 'search' ? settled.query : '';
  const search = useQuery({
    queryKey: [...EVENT_ROOMS_QUERY_KEY, 'people', query],
    queryFn: () => searchMeetEventRoomPeople(query),
    enabled: open && query.length > 0,
    retry: false,
    staleTime: 30_000,
  });

  const current = classifyPeopleInput(trimmed);
  if (current.kind !== 'search') return current;
  if (debounced !== trimmed || search.isFetching || search.isPending) {
    return { kind: 'loading' };
  }
  if (search.isError) {
    return meetEventRoomErrorCode(search.error) === 'rate_limited'
      ? {
          kind: 'rate_limited',
          retryAfter:
            search.error instanceof InternalApiError
              ? (search.error.retryAfter ?? null)
              : null,
        }
      : { kind: 'error' };
  }
  const people = search.data?.people ?? [];
  return people.length > 0 ? { kind: 'results', people } : { kind: 'empty' };
}

/**
 * Names for chosen accounts. Rooms store only account IDs, so a person picked
 * in this session is remembered in the query cache; other IDs show as-is.
 */
export function useKnownPeople() {
  const queryClient = useQueryClient();
  return {
    remember: (person: MeetEventRoomPerson) => {
      queryClient.setQueryDefaults(PERSON_KEY, { gcTime: Infinity });
      queryClient.setQueryData([...PERSON_KEY, person.id], person);
    },
    lookup: (id: string) =>
      queryClient.getQueryData<MeetEventRoomPerson>([...PERSON_KEY, id]),
  };
}
