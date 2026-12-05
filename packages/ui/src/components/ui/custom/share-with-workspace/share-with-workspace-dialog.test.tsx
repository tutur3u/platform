import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type {
  ResourceGrant,
  ResourceGrantsResponse,
} from '@tuturuuu/internal-api/resource-grants';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShareWithWorkspaceDialog } from './share-with-workspace-dialog';
import { WhoHasAccessSection } from './who-has-access-section';

const api = vi.hoisted(() => ({
  listResourceGrants: vi.fn(),
  listResourceGrantShareTargets: vi.fn(),
  resolveResourceGrantShareTarget: vi.fn(),
  createResourceGrant: vi.fn(),
  updateResourceGrant: vi.fn(),
  revokeResourceGrant: vi.fn(),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('@tuturuuu/internal-api/resource-grants', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/internal-api/resource-grants')
  >()),
  ...api,
}));
vi.mock('../../sonner', () => ({ toast }));
vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) =>
      values ? `${key} ${JSON.stringify(values)}` : key,
  useFormatter: () => ({
    dateTime: (date: Date) => date.toISOString().slice(0, 10),
  }),
  useLocale: () => 'en',
}));
// cmdk and Radix popovers need layout APIs jsdom lacks; a native select keeps
// the picker contract (options in, chosen id out) under test.
vi.mock('../combobox', () => ({
  Combobox: ({
    options,
    selected,
    onChange,
    ariaLabel,
    onSearchChange,
    onCreate,
  }: {
    options: { value: string; label: string }[];
    selected: string;
    onChange: (value: string) => void;
    ariaLabel: string;
    onSearchChange?: (value: string) => void;
    onCreate?: (value: string) => unknown;
  }) => (
    <>
      <select
        aria-label={ariaLabel}
        value={selected}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="" />
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <input
        aria-label="search"
        onChange={(event) => onSearchChange?.(event.target.value)}
      />
      {onCreate ? (
        <button
          type="button"
          onClick={(event) => {
            const input = event.currentTarget
              .previousElementSibling as HTMLInputElement;
            const created = onCreate(input.value);
            if (typeof created === 'string') onChange(created);
          }}
        >
          use-id
        </button>
      ) : null}
    </>
  ),
}));

const WS_ID = '11111111-1111-4111-8111-111111111111';
const PARTNER_ID = '22222222-2222-4222-8222-222222222222';
const PASTED_ID = '44444444-4444-4444-8444-444444444444';

/** Picks the first selectable day in the expiry calendar. */
function pickExpiry() {
  fireEvent.click(screen.getByRole('button', { name: 'expiry_label' }));
  const days = screen
    .getAllByRole('gridcell')
    .flatMap((cell) => [...cell.querySelectorAll('button:not([disabled])')]);
  fireEvent.click(days[days.length - 1] as HTMLElement);
}

const grant: ResourceGrant = {
  id: 'grant-1',
  resourceType: 'research_project',
  resourceId: 'project-1',
  ownerWsId: WS_ID,
  granteeWsId: '33333333-3333-4333-8333-333333333333',
  grantee: {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Partner Lab',
    avatarUrl: null,
  },
  role: 'reviewer',
  expiresAt: '2027-01-31T16:59:59.999Z',
  createdAt: '2026-12-01T00:00:00.000Z',
  createdBy: null,
  updatedAt: null,
  revokedAt: null,
  status: 'active',
};

function listResponse(
  overrides: Partial<ResourceGrantsResponse> = {}
): ResourceGrantsResponse {
  return { available: true, canManage: true, data: [grant], ...overrides };
}

function wrap(children: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

const resource = {
  wsId: WS_ID,
  resourceType: 'research_project' as const,
  resourceId: 'project-1',
};

beforeEach(() => {
  api.listResourceGrantShareTargets.mockResolvedValue({
    data: [{ id: PARTNER_ID, name: 'Acme Partners', avatarUrl: null }],
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ShareWithWorkspaceDialog', () => {
  it('lists current grants with role, expiry and status', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse());
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    expect(await screen.findByText('Partner Lab')).toBeInTheDocument();
    expect(screen.getByText('status_active')).toBeInTheDocument();
    expect(screen.getByText('until {"date":"2027-01-31"}')).toBeInTheDocument();
    expect(api.listResourceGrants).toHaveBeenCalledWith(WS_ID, {
      resourceType: 'research_project',
      resourceId: 'project-1',
    });
    expect(api.listResourceGrantShareTargets).toHaveBeenCalledWith(
      WS_ID,
      'research_project'
    );
  });

  it('requires an expiry before sharing with a partner workspace', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse({ data: [] }));
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    const picker = await screen.findByLabelText('workspace_label');
    await screen.findByRole('option', { name: 'Acme Partners' });
    fireEvent.change(picker, { target: { value: PARTNER_ID } });
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'expiry_required'
    );
    expect(api.createResourceGrant).not.toHaveBeenCalled();
  });

  it('confirms a pasted workspace ID by its display name before sharing', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse({ data: [] }));
    api.resolveResourceGrantShareTarget.mockResolvedValue({
      data: { id: PASTED_ID, name: 'Pasted Partner', avatarUrl: null },
    });
    api.createResourceGrant.mockResolvedValue({ data: grant });
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    fireEvent.change(await screen.findByLabelText('search'), {
      target: { value: PASTED_ID },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'use-id' }));
    pickExpiry();
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    const confirm = await screen.findByRole('alertdialog');
    expect(within(confirm).getByText('Pasted Partner')).toBeInTheDocument();
    expect(within(confirm).queryByText(PASTED_ID)).toBeNull();
    expect(api.resolveResourceGrantShareTarget).toHaveBeenCalledWith(
      WS_ID,
      'research_project',
      PASTED_ID
    );
    expect(api.createResourceGrant).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole('button', { name: 'submit' }));
    await waitFor(() =>
      expect(api.createResourceGrant).toHaveBeenCalledWith(
        WS_ID,
        expect.objectContaining({
          resourceType: 'research_project',
          resourceId: 'project-1',
          granteeWsId: PASTED_ID,
          role: 'viewer',
        })
      )
    );
  });

  it('shows one generic message when a pasted ID cannot receive access', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse({ data: [] }));
    api.resolveResourceGrantShareTarget.mockRejectedValue(
      Object.assign(new Error('unavailable'), {
        status: 404,
        code: 'RESOURCE_GRANT_GRANTEE_UNAVAILABLE',
      })
    );
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    fireEvent.change(await screen.findByLabelText('search'), {
      target: { value: PASTED_ID },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'use-id' }));
    pickExpiry();
    fireEvent.click(screen.getByRole('button', { name: 'submit' }));

    expect(
      await screen.findByText('error_grantee_unavailable')
    ).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(api.createResourceGrant).not.toHaveBeenCalled();
  });

  it('warns managers about a grant that ends within the warning window', async () => {
    const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
    api.listResourceGrants.mockResolvedValue(
      listResponse({ data: [{ ...grant, expiresAt: soon }] })
    );
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    expect(await screen.findByText('expires_soon')).toBeInTheDocument();
    expect(screen.queryByText('status_active')).toBeNull();
  });

  it('asks for a workspace before sharing', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse({ data: [] }));
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    fireEvent.click(await screen.findByRole('button', { name: 'submit' }));

    expect(await screen.findByText('workspace_required')).toBeInTheDocument();
    expect(api.createResourceGrant).not.toHaveBeenCalled();
  });

  it('revokes only after confirming in the shared alert dialog', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse());
    api.revokeResourceGrant.mockResolvedValue({
      data: { ...grant, status: 'revoked' },
    });
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'revoke_label {"name":"Partner Lab"}',
      })
    );
    const confirm = await screen.findByRole('alertdialog');
    expect(api.revokeResourceGrant).not.toHaveBeenCalled();

    fireEvent.click(
      within(confirm).getByRole('button', { name: 'revoke_confirm' })
    );
    await waitFor(() =>
      expect(api.revokeResourceGrant).toHaveBeenCalledWith(WS_ID, 'grant-1')
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('revoked_toast')
    );
  });

  it('maps API error codes to localized toasts', async () => {
    api.listResourceGrants.mockResolvedValue(listResponse());
    api.revokeResourceGrant.mockRejectedValue(
      Object.assign(new Error('gone'), {
        status: 409,
        code: 'RESOURCE_GRANT_REVOKED',
      })
    );
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'revoke_label {"name":"Partner Lab"}',
      })
    );
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'revoke_confirm',
      })
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('error_revoked')
    );
  });

  it('shows the unavailable state without a form', async () => {
    api.listResourceGrants.mockResolvedValue(
      listResponse({ available: false, data: [] })
    );
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    expect(await screen.findByText('unavailable_title')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'submit' })).toBeNull();
    expect(api.listResourceGrantShareTargets).not.toHaveBeenCalled();
  });

  it('keeps the list read-only when the caller cannot manage grants', async () => {
    api.listResourceGrants.mockResolvedValue(
      listResponse({ canManage: false })
    );
    wrap(<ShareWithWorkspaceDialog {...resource} open trigger={null} />);

    expect(
      await screen.findByText('role_reviewer · until {"date":"2027-01-31"}')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'submit' })).toBeNull();
    expect(
      screen.queryByRole('button', {
        name: 'revoke_label {"name":"Partner Lab"}',
      })
    ).toBeNull();
  });
});

describe('WhoHasAccessSection', () => {
  it('renders nothing when the list route refuses the caller', async () => {
    api.listResourceGrants.mockRejectedValue(
      Object.assign(new Error('forbidden'), {
        status: 403,
        code: 'RESOURCE_GRANT_FORBIDDEN',
      })
    );
    const { container } = wrap(<WhoHasAccessSection {...resource} />);

    await waitFor(() => expect(api.listResourceGrants).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('renders nothing while the feature flag is off', async () => {
    api.listResourceGrants.mockRejectedValue(
      Object.assign(new Error('not found'), { status: 404 })
    );
    const { container } = wrap(<WhoHasAccessSection {...resource} />);

    await waitFor(() => expect(api.listResourceGrants).toHaveBeenCalled());
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('shows the not-available state before the grants store is ready', async () => {
    api.listResourceGrants.mockResolvedValue(
      listResponse({ available: false, data: [] })
    );
    wrap(<WhoHasAccessSection {...resource} />);

    expect(await screen.findByText('unavailable_title')).toBeInTheDocument();
    expect(screen.queryByText('trigger')).toBeNull();
  });
});
