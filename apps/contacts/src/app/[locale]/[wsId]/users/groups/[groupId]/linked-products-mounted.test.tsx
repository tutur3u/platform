// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { APP_BASE_GLOBAL } from '@tuturuuu/start-bridge/app-url';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@/start-bridge/app-base';
import GroupMemberActions from './group-member-actions';
import LinkedProductsClient from './linked-products-client';

const WS_ID = '42529372-c669-4833-bb32-2cab1f4ffd83';
const GROUP_ID = 'ba787a5e-4ac4-4e82-8209-1f5478701d9f';
const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';
const WAREHOUSE_ID = '22222222-2222-4222-8222-222222222222';
const UNIT_ID = '33333333-3333-4333-8333-333333333333';
const USER_ID = '44444444-4444-4444-8444-444444444444';

const toastMock = vi.hoisted(() => {
  const fn = vi.fn();
  return Object.assign(fn, {
    error: vi.fn(),
    info: vi.fn(),
    success: vi.fn(),
  });
});

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: toastMock,
}));

vi.mock('@tuturuuu/ui/dialog', () => ({
  Dialog: ({ children, open }: { children: ReactNode; open?: boolean }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogDescription: ({ children }: { children: ReactNode }) => (
    <p>{children}</p>
  ),
  DialogFooter: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogHeader: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock('@tuturuuu/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuItem: ({
    children,
    disabled,
    onClick,
  }: {
    children: ReactNode;
    disabled?: boolean;
    onClick?: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  ),
}));

vi.mock('@tuturuuu/ui/accordion', () => ({
  Accordion: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  AccordionItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AccordionTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  AccordionContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock('@tuturuuu/ui/scroll-area', () => ({
  ScrollArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

vi.mock('@tuturuuu/ui/custom/combobox', () => ({
  Combobox: ({
    options,
    onChange,
    selected,
  }: {
    options: Array<{ value: string; label: string }>;
    onChange?: (value: string) => void;
    selected?: string;
  }) => (
    <select
      aria-label="product-combobox"
      value={selected ?? ''}
      onChange={(e) => onChange?.(e.target.value)}
    >
      <option value="">--</option>
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  ),
}));

vi.mock('@tuturuuu/ui/select', () => ({
  Select: ({
    children,
    onValueChange,
    value,
  }: {
    children: ReactNode;
    onValueChange?: (value: string) => void;
    value?: string;
  }) => (
    <select
      aria-label="select-control"
      value={value ?? ''}
      onChange={(e) => onValueChange?.(e.target.value)}
    >
      <option value="">--</option>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ children, value }: { children: ReactNode; value: string }) => (
    <option value={value}>{children}</option>
  ),
}));

function setAppBase(base: string | undefined) {
  const g = globalThis as Record<string, unknown>;
  if (base === undefined) {
    delete g[APP_BASE_GLOBAL];
  } else {
    g[APP_BASE_GLOBAL] = base;
  }
}

function makeJsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Contacts mounted /contacts group product linking & member adding', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    setAppBase(undefined);
    vi.unstubAllGlobals();
  });

  it('loads products and submits linked product under /contacts mount without calling dead /product-warehouses', async () => {
    setAppBase('/contacts');

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === `/contacts/api/v1/workspaces/${WS_ID}/products/options`) {
          return makeJsonResponse({
            data: [
              {
                category_id: 'cat-1',
                description: null,
                id: PRODUCT_ID,
                inventory_products: [
                  {
                    inventory_units: { id: UNIT_ID, name: 'Cái' },
                    inventory_warehouses: {
                      id: WAREHOUSE_ID,
                      name: 'Easy Center - 24 Trường Sa',
                    },
                    unit_id: UNIT_ID,
                    warehouse_id: WAREHOUSE_ID,
                  },
                ],
                manufacturer: null,
                name: '630.000đ - 8 days',
              },
            ],
            warehouses: [
              { id: WAREHOUSE_ID, name: 'Easy Center - 24 Trường Sa' },
            ],
          });
        }
        if (
          url ===
            `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products` &&
          init?.method === 'POST'
        ) {
          return makeJsonResponse({ message: 'success' });
        }
        return makeJsonResponse({ message: 'Not Found' }, 404);
      }
    );
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <LinkedProductsClient
          wsId={WS_ID}
          groupId={GROUP_ID}
          canUpdateLinkedProducts
          initialLinkedProducts={{ items: [], count: 0 }}
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/contacts/api/v1/workspaces/${WS_ID}/products/options`,
        expect.objectContaining({ cache: 'no-store' })
      );
    });

    fireEvent.click(
      screen.getByRole('button', { name: 'user-data-table.link_product' })
    );

    const productSelect = await screen.findByLabelText('product-combobox');
    await waitFor(() => {
      expect(screen.getByText('630.000đ - 8 days')).toBeTruthy();
    });

    fireEvent.change(productSelect, { target: { value: PRODUCT_ID } });

    const [warehouseSelect] = await screen.findAllByLabelText('select-control');
    expect(warehouseSelect).toBeTruthy();
    fireEvent.change(warehouseSelect!, { target: { value: WAREHOUSE_ID } });

    const selectsAfterWarehouse =
      await screen.findAllByLabelText('select-control');
    const unitSelect = selectsAfterWarehouse[1];
    expect(unitSelect).toBeTruthy();
    fireEvent.change(unitSelect!, { target: { value: UNIT_ID } });

    fireEvent.click(
      screen.getByRole('button', { name: 'ws-groups.link_product' })
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/linked-products`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            productId: PRODUCT_ID,
            warehouseId: WAREHOUSE_ID,
            unitId: UNIT_ID,
          }),
        })
      );
    });

    const requestedUrls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(
      requestedUrls.some((url) => url.includes('product-warehouses'))
    ).toBe(false);
    expect(requestedUrls.every((url) => url.startsWith('/contacts/api/'))).toBe(
      true
    );
  });

  it('keeps standalone subdomain root API paths when app base is empty', async () => {
    setAppBase('');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === `/api/v1/workspaces/${WS_ID}/products/options`) {
        return makeJsonResponse({ data: [], warehouses: [] });
      }
      return makeJsonResponse({ message: 'Not Found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <LinkedProductsClient
          wsId={WS_ID}
          groupId={GROUP_ID}
          canUpdateLinkedProducts
          initialLinkedProducts={{ items: [], count: 0 }}
        />
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/v1/workspaces/${WS_ID}/products/options`,
        expect.objectContaining({ cache: 'no-store' })
      );
    });
  });

  it('routes group member search and STUDENT member add through /contacts mount', async () => {
    setAppBase('/contacts');

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.startsWith(`/contacts/api/v1/workspaces/${WS_ID}/users?`)) {
          return makeJsonResponse({
            count: 1,
            data: [
              {
                avatar_url: null,
                display_name: 'Customer A',
                email: 'customer@example.com',
                full_name: 'Customer A',
                id: USER_ID,
              },
            ],
          });
        }
        if (
          url ===
            `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members` &&
          init?.method === 'POST'
        ) {
          return makeJsonResponse({ message: 'success' });
        }
        return makeJsonResponse({ message: 'Not Found' }, 404);
      }
    );
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <GroupMemberActions
          wsId={WS_ID}
          groupId={GROUP_ID}
          memberIds={new Set()}
          managerIds={new Set()}
          canManageMembers
          canManageManagers={false}
        />
      </QueryClientProvider>
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'ws-user-group-details.add_members' })
    );

    const candidate = await screen.findByText('Customer A');
    fireEvent.click(candidate);

    fireEvent.click(screen.getByRole('button', { name: 'common.submit' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        `/contacts/api/v1/workspaces/${WS_ID}/user-groups/${GROUP_ID}/members`,
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            memberIds: [USER_ID],
            role: 'STUDENT',
          }),
        })
      );
    });
  });
});
