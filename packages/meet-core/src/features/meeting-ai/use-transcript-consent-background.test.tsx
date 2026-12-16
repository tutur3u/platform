// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('@tuturuuu/internal-api', () => ({
  readMeetTranscriptConsent: f.read,
  setMeetTranscriptChoice: vi.fn(),
}));

import {
  transcriptConsentKey,
  useTranscriptConsent,
} from './use-transcript-consent';

afterEach(cleanup);

it('keeps renewing the room read while the meeting tab is in the background', async () => {
  f.read.mockResolvedValue({ available: false, reason: 'disabled' });
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  renderHook(() => useTranscriptConsent('m'), { wrapper });
  await waitFor(() => expect(f.read).toHaveBeenCalled());
  const observer = client
    .getQueryCache()
    .find({ queryKey: transcriptConsentKey('m') })
    ?.observers.at(0);
  expect(observer?.options.refetchIntervalInBackground).toBe(true);
});
