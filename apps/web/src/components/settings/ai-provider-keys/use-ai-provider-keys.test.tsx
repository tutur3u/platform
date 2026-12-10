// @vitest-environment jsdom
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { saveWorkspaceAiProviderKey } from '@tuturuuu/internal-api/ai-provider-keys';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/internal-api/ai-provider-keys', async (original) => ({
  ...(await original<
    typeof import('@tuturuuu/internal-api/ai-provider-keys')
  >()),
  saveWorkspaceAiProviderKey: vi.fn(),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { SaveKeyDialog } from './save-key-dialog';

const KEY = 'sk-fixture-0000000000001234';
const save = vi.mocked(saveWorkspaceAiProviderKey);

function openDialog(client = new QueryClient()) {
  const onClose = vi.fn();
  const view = render(
    <QueryClientProvider client={client}>
      <SaveKeyDialog
        onClose={onClose}
        provider="openai"
        replacing={false}
        wsId="ws"
      />
    </QueryClientProvider>
  );
  return { client, onClose, ...view };
}

function submit(key: string) {
  fireEvent.change(screen.getByLabelText('key_label'), {
    target: { value: key },
  });
  fireEvent.click(screen.getByRole('button', { name: 'save' }));
}

const cached = (client: QueryClient) =>
  JSON.stringify(
    client
      .getMutationCache()
      .getAll()
      .map((mutation) => mutation.state)
  );

// Returns nothing: Vitest calls a function returned by `beforeEach` as teardown,
// and `mockReset` returns the mock, whose configured rejection would fail the test.
beforeEach(() => {
  save.mockReset();
});
afterEach(() => onlineManager.setOnline(true));

describe('saving a provider key', () => {
  it('keeps the key out of the mutation cache when the save fails and the dialog stays open', async () => {
    save.mockRejectedValue(new InternalApiError('key_rejected', 422));
    const { client, onClose } = openDialog();

    submit(KEY);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'errors.key_rejected'
    );
    expect(save).toHaveBeenCalledWith('ws', {
      apiKey: KEY,
      provider: 'openai',
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // The failed mutation is still observed, so it is still cached.
    const [mutation] = client.getMutationCache().getAll();
    expect(mutation?.state.status).toBe('error');
    expect(mutation?.state.variables).toBe('openai');
    expect(cached(client)).not.toContain(KEY);
    expect(screen.getByLabelText('key_label')).toHaveValue('');
  });

  it('sends the newly typed key on a second attempt', async () => {
    save
      .mockRejectedValueOnce(new InternalApiError('key_rejected', 422))
      .mockResolvedValueOnce({ last4: '5678' });
    const { client, onClose } = openDialog();
    submit(KEY);
    await screen.findByRole('alert');

    submit('sk-fixture-0000000000005678');

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(save).toHaveBeenLastCalledWith('ws', {
      apiKey: 'sk-fixture-0000000000005678',
      provider: 'openai',
    });
    expect(cached(client)).not.toContain('sk-fixture');
  });

  it('holds no copy of the key once the request has taken it', async () => {
    save.mockRejectedValue(new InternalApiError('key_rejected', 422));
    const { client } = openDialog();

    submit(KEY);
    await screen.findByRole('alert');
    // Running the cached mutation again sends whatever is still held for it.
    const [mutation] = client.getMutationCache().getAll();
    await expect(
      mutation!.options.mutationFn!('openai', {} as never)
    ).rejects.toThrow('key_rejected');

    expect(save).toHaveBeenLastCalledWith('ws', {
      apiKey: '',
      provider: 'openai',
    });
  });

  // A paused save would leave the key waiting until the connection returns.
  it('hands the key to the request at once while offline', async () => {
    save.mockRejectedValue(new InternalApiError('provider_unavailable', 502));
    onlineManager.setOnline(false);
    const { client } = openDialog();

    submit(KEY);

    await screen.findByRole('alert');
    expect(save).toHaveBeenCalledWith('ws', {
      apiKey: KEY,
      provider: 'openai',
    });
    expect(client.getMutationCache().getAll()[0]?.state.isPaused).toBe(false);
  });

  // A retry would find the key already taken and send an empty one.
  it('sends a failed save once even when the client retries mutations', async () => {
    save.mockRejectedValue(new InternalApiError('provider_unavailable', 502));
    openDialog(
      new QueryClient({
        defaultOptions: { mutations: { retry: 2, retryDelay: 0 } },
      })
    );

    submit(KEY);

    await screen.findByRole('alert');
    expect(save).toHaveBeenCalledOnce();
  });

  it('drops a settled save from the cache once the dialog is gone', async () => {
    save.mockResolvedValue({ last4: '1234' });
    const { client, onClose, unmount } = openDialog();
    submit(KEY);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());

    unmount();

    await waitFor(() => expect(client.getMutationCache().getAll()).toEqual([]));
  });
});
