import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  json: vi.fn(),
  // Reports and invoices load beside the list, so they never take one of its
  // ordered answers.
  records: vi.fn(async (_path: string): Promise<unknown> => ({
    className: 'English A2',
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    saved: false,
    digest: null,
    records: null,
    reports: [],
  })),
  invoice: vi.fn(async (_path: string): Promise<unknown> => ({
    current: {
      reference: '8b000000-0000-4000-8000-000000000005',
      description: null,
      issuedAt: '2026-12-01T20:00:00Z',
      paidAt: null,
      months: [],
      classes: [],
      lines: [],
      discount: '0',
      rounding: '0',
      center: { name: null, address: null, phone: null },
    },
    digest: '3'.repeat(64),
    shared: null,
  })),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('next-intl', () => ({
  useLocale: () => 'vi',
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
}));

vi.mock('@tuturuuu/internal-api/client', () => ({
  encodePathSegment: (s: string) => encodeURIComponent(s),
  getInternalApiClient: () => ({
    json: (path: string, init?: unknown) =>
      path.includes('/reports/')
        ? mocks.records(path)
        : path.includes('/invoices/')
          ? mocks.invoice(path)
          : mocks.json(path, init),
  }),
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}));

vi.mock('@tuturuuu/ui/badge', () => ({
  Badge: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));

vi.mock('@tuturuuu/ui/button', () => ({
  Button: ({
    children,
    ...props
  }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
}));

vi.mock('@tuturuuu/ui/input', () => ({
  Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input {...props} />
  ),
}));

vi.mock('@tuturuuu/ui/checkbox', () => ({
  Checkbox: ({
    checked,
    disabled,
    onCheckedChange,
    'aria-label': ariaLabel,
  }: {
    checked?: boolean;
    disabled?: boolean;
    onCheckedChange?: () => void;
    'aria-label'?: string;
  }) => (
    <input
      aria-label={ariaLabel}
      checked={Boolean(checked)}
      disabled={disabled}
      onChange={() => onCheckedChange?.()}
      type="checkbox"
    />
  ),
}));

import { ParentPortalClient } from './parent-portal-client';

const wsId = '8b000000-0000-4000-8000-000000000001';
const linkId = '8b000000-0000-4000-8000-000000000002';
const verificationId = '8b000000-0000-4000-8000-000000000003';
const metricId = '8b000000-0000-4000-8000-000000000004';
const invoiceId = '8b000000-0000-4000-8000-000000000005';
const releaseInvoiceId = '8b000000-0000-4000-8000-000000000006';
const digest1 = '1'.repeat(64);
const digest2 = '2'.repeat(64);

/** Any part of the page that needs only a query client. */
function renderWithClient(element: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{element}</QueryClientProvider>
  );
}

function renderClient() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ParentPortalClient wsId={wsId} />
    </QueryClientProvider>
  );
  return { ...view, client };
}

function renderClientWithRetryDefaults(options?: { retryDelay?: number }) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 30 * 60_000,
        refetchOnWindowFocus: false,
        ...(options?.retryDelay !== undefined
          ? { retryDelay: options.retryDelay }
          : {}),
        staleTime: 5 * 60_000,
      },
    },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <ParentPortalClient wsId={wsId} />
    </QueryClientProvider>
  );
  return { ...view, client };
}

// Synthetic pages for the paging, eligibility and capacity behaviour.
const familiesPath = `/api/v1/workspaces/${wsId}/parent-portal/families`;
const previewPath = `${familiesPath}/${verificationId}`;

function familyRow(over: Record<string, unknown> = {}) {
  return {
    link_id: linkId,
    contact_id: '8b000000-0000-4000-8000-000000000010',
    child_name: 'Sam',
    parent_name: 'Alex',
    accepted_at: '2026-12-13T08:00:00Z',
    verification_id: verificationId,
    verified_at: '2026-12-13T08:01:00Z',
    revoked_at: null,
    active_releases: 1,
    hidden_releases: 0,
    eligible: true,
    ...over,
  };
}

function previewItem(over: Record<string, unknown> = {}) {
  return {
    kind: 'report' as const,
    source_id: metricId,
    title: 'December Report',
    grade: '9',
    result: null,
    feedback: null,
    amount: null,
    paid_amount: null,
    currency: null,
    digest: digest1,
    release_id: null,
    release_state: 'unpublished' as const,
    published_at: null,
    ...over,
  };
}

/** The publish button, once the ticked reports' class records have loaded. */
async function readyToPublish(count: number) {
  const button = screen.getByRole('button', {
    name: `publish_selected:{"count":${count}}`,
  });
  await waitFor(() => {
    if ((button as HTMLButtonElement).disabled) throw new Error('disabled');
  });
  return button;
}

export {
  readyToPublish,
  renderWithClient,
  mocks,
  wsId,
  linkId,
  verificationId,
  metricId,
  invoiceId,
  releaseInvoiceId,
  digest1,
  digest2,
  renderClient,
  renderClientWithRetryDefaults,
  familiesPath,
  previewPath,
  familyRow,
  previewItem,
};
