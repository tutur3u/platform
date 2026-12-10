// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  listWorkspaceAiProviderKeys,
  revokeWorkspaceAiProviderKey,
  WORKSPACE_AI_PROVIDER_KEY_NOT_STORED,
} from '@tuturuuu/internal-api/ai-provider-keys';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { toast } from '@tuturuuu/ui/sonner';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/internal-api/ai-provider-keys', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/internal-api/ai-provider-keys')
  >()),
  listWorkspaceAiProviderKeys: vi.fn(),
  revokeWorkspaceAiProviderKey: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('next-intl', () => ({
  useFormatter: () => ({ relativeTime: () => '' }),
  useTranslations: () => (key: string) => key,
}));

import { AiProviderKeysPanel } from './ai-provider-keys-panel';

const list = vi.mocked(listWorkspaceAiProviderKeys);
const revoke = vi.mocked(revokeWorkspaceAiProviderKey);

const storedKey = {
  allowPlatformFallback: true,
  createdAt: '2026-12-01T08:00:00Z',
  enabledGroups: [],
  lastErrorClass: null,
  last4: '1234',
  lastValidatedAt: null,
  provider: 'openai' as const,
  status: 'active' as const,
  updatedAt: '2026-12-01T08:00:00Z',
};

function load(
  available: boolean,
  { removalAvailable = true, keys = [] as (typeof storedKey)[] } = {}
) {
  // While keys are unavailable the API lists none, whatever is stored.
  list.mockResolvedValue({ available, events: [], keys, removalAvailable });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AiProviderKeysPanel wsId="ws" />
    </QueryClientProvider>
  );
}

async function removeOpenAiKey() {
  const buttons = await screen.findAllByRole('button', {
    name: 'remove_stored',
  });
  // One per provider, in the order google, openai, anthropic.
  expect(buttons).toHaveLength(3);
  expect(buttons[1]).toHaveAccessibleDescription('OpenAI');
  fireEvent.click(buttons[1]!);
  fireEvent.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'remove',
    })
  );
}

beforeEach(() => vi.clearAllMocks());

describe('AI provider keys panel while keys are unavailable', () => {
  it('removes a stored key from a fresh load', async () => {
    revoke.mockResolvedValue(undefined);
    load(false);

    await removeOpenAiKey();

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('events.revoked')
    );
    expect(revoke).toHaveBeenCalledWith('ws', 'openai');
  });

  it('offers nothing but removal', async () => {
    load(false);
    await screen.findByText('unavailable');

    expect(
      screen.getAllByRole('button').map((button) => button.textContent)
    ).toEqual(['remove_stored', 'remove_stored', 'remove_stored']);
    // Whether a key is stored is unknown, so no row claims it is not set.
    expect(screen.queryByText('status.not_set')).not.toBeInTheDocument();
  });

  it('offers no removal when the deployment cannot remove a key', async () => {
    load(false, { removalAvailable: false });
    await screen.findByText('unavailable');

    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('says so when the API confirms there is no stored key', async () => {
    revoke.mockRejectedValue(
      new InternalApiError(
        'not_found',
        404,
        WORKSPACE_AI_PROVIDER_KEY_NOT_STORED
      )
    );
    load(false);

    await removeOpenAiKey();

    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith('no_stored_key')
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    // The handler's answer to a caller who lost access.
    ['a denied', new InternalApiError('not_found', 404)],
    ['a plain', new InternalApiError('Internal API request failed: 404', 404)],
  ])('reports %s 404 as a failure and keeps the row', async (_, error) => {
    revoke.mockRejectedValue(error);
    load(false);

    await removeOpenAiKey();

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('errors.generic')
    );
    expect(toast.info).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getAllByRole('button', { name: 'remove_stored' })
      ).toHaveLength(3)
    );
  });
});

describe('AI provider keys panel while keys are available', () => {
  it.each([
    [true, 1],
    [false, 0],
  ])(
    'offers removal of a listed key only when removal is available (%s)',
    async (removalAvailable, buttons) => {
      load(true, { keys: [storedKey], removalAvailable });

      await screen.findByRole('button', { name: 'replace' });
      expect(screen.queryAllByRole('button', { name: 'remove' })).toHaveLength(
        buttons
      );
    }
  );

  it('offers adding a key and no blind removal', async () => {
    load(true);

    expect(await screen.findAllByRole('button', { name: 'add' })).toHaveLength(
      3
    );
    expect(
      screen.queryByRole('button', { name: 'remove_stored' })
    ).not.toBeInTheDocument();
  });
});
