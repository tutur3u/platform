// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@tuturuuu/internal-api/ai-provider-keys', () => ({
  listWorkspaceAiProviderKeys: vi.fn(),
  revokeWorkspaceAiProviderKey: vi.fn(),
  saveWorkspaceAiProviderKey: vi.fn(async () => ({ last4: '1234' })),
  testWorkspaceAiProviderKey: vi.fn(),
  updateWorkspaceAiProviderKeySettings: vi.fn(),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import { useAiProviderKeyMutations } from './use-ai-provider-keys';

describe('useAiProviderKeyMutations', () => {
  it('drops the typed key from the mutation cache once the save is unobserved', async () => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result, unmount } = renderHook(
      () => useAiProviderKeyMutations('ws'),
      { wrapper }
    );
    await act(async () => {
      await result.current.save.mutateAsync({
        apiKey: 'sk-fixture-0000000000001234',
        provider: 'openai',
      });
    });
    unmount();
    await waitFor(() => expect(client.getMutationCache().getAll()).toEqual([]));
  });
});
