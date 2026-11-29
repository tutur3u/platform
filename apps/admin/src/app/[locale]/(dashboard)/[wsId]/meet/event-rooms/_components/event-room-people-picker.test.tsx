// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';
import { PEOPLE_SEARCH_DEBOUNCE_MS } from '../_lib/use-event-room-people-search';

const api = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock(
  '@tuturuuu/internal-api/infrastructure/meet-event-rooms',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/internal-api/infrastructure/meet-event-rooms')
    >()),
    searchMeetEventRoomPeople: api.search,
  })
);

import { EventRoomPeoplePicker } from './event-room-people-picker';

// cmdk measures its list and scrolls the active item, which jsdom lacks.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= () => {};

const copy = en['meet-event-rooms'];
const ANH = {
  id: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
  displayName: 'Ngoc Anh',
  email: 'anh@example.com',
};

function Harness({ initial = [] as string[] }) {
  const [value, setValue] = useState(initial);
  return (
    <EventRoomPeoplePicker
      id="hosts"
      value={value}
      max={20}
      onChange={setValue}
    />
  );
}

function show(initial?: string[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en}>
        <Harness initial={initial} />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: copy.people_add }));
}

async function type(text: string) {
  fireEvent.change(
    screen.getByPlaceholderText(copy.people_search_placeholder),
    {
      target: { value: text },
    }
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(PEOPLE_SEARCH_DEBOUNCE_MS + 50);
  });
}

describe('Event room people picker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
  });
  afterEach(() => vi.useRealTimers());

  it('sends no query below three characters', async () => {
    show();
    await type('ng');
    expect(screen.getByText(copy.people_min_query)).toBeInTheDocument();
    expect(api.search).not.toHaveBeenCalled();
  });

  it('debounces typing into one search and adds a named chip', async () => {
    api.search.mockResolvedValue({ people: [ANH] });
    show();
    fireEvent.change(
      screen.getByPlaceholderText(copy.people_search_placeholder),
      { target: { value: 'ngo' } }
    );
    await type('ngoc');
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(api.search).toHaveBeenCalledWith('ngoc');

    fireEvent.click(await screen.findByText('Ngoc Anh'));
    expect(screen.getByText('Ngoc Anh')).toBeInTheDocument();
    expect(screen.getByText('anh@example.com')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Ngoc Anh' }));
    expect(screen.queryByText('Ngoc Anh')).not.toBeInTheDocument();
  });

  it('shows the empty and failure states', async () => {
    api.search.mockResolvedValueOnce({ people: [] });
    show();
    await type('nobody');
    expect(await screen.findByText(copy.people_empty)).toBeInTheDocument();

    api.search.mockRejectedValueOnce(new InternalApiError('unavailable', 503));
    await type('broken');
    expect(await screen.findByText(copy.people_error)).toBeInTheDocument();
  });

  it('reports rate limiting with the retry delay', async () => {
    api.search.mockRejectedValue(
      new InternalApiError('rate_limited', 429, 'rate_limited', 42)
    );
    show();
    await type('ngoc');
    expect(
      await screen.findByText('Too many searches. Try again in 42 seconds.')
    ).toBeInTheDocument();
  });

  it('adds pasted account IDs without searching', async () => {
    show();
    await type(`${ANH.id}, 0b7c2f7e-6d3c-4d55-8a41-8d6f1c1f4a10`);
    fireEvent.click(screen.getByText('Add 2 account IDs'));
    expect(screen.getByText(ANH.id)).toBeInTheDocument();
    expect(api.search).not.toHaveBeenCalled();
  });
});
