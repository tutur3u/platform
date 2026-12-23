// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';
import { InstrumentsWorkspace } from './instruments-workspace';
import type {
  InstrumentProduct,
  PortfolioResponse,
  WalletOption,
} from './types';

const used = vi.hoisted(() => new Set<string>());

vi.mock('next-intl', () => {
  const t = (key: string, params?: Record<string, unknown>) => {
    used.add(key);
    return params ? `${key}:${JSON.stringify(params)}` : key;
  };
  return { useLocale: () => 'en', useTranslations: () => t };
});
vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
  })
);
// A native select: jsdom cannot open the real one.
vi.mock('@tuturuuu/ui/select', () => ({
  Select: (props: {
    children: ReactNode;
    onValueChange: (value: string) => void;
    value: string;
  }) => (
    <select
      onChange={(e) => props.onValueChange(e.target.value)}
      value={props.value}
    >
      <option value="">-</option>
      {props.children}
    </select>
  ),
  SelectContent: (props: { children: ReactNode }) => props.children,
  SelectItem: (props: { children: ReactNode; value: string }) => (
    <option value={props.value}>{props.children}</option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
}));

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const PRODUCT: InstrumentProduct = {
  currency: 'VND',
  day_count_basis: 365,
  face_value: 100_000_000,
  id: 'p-1',
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
  rounding_mode: 'half_up',
};
const WALLETS: WalletOption[] = [
  { currency: 'JPY', id: 'w-jpy', name: 'Yen', type: 'STANDARD' },
  { currency: 'VND', id: 'w-card', name: 'Card', type: 'CREDIT' },
  { currency: 'VND', id: 'w-vnd', name: 'Dong', type: 'STANDARD' },
];

type Sent = { body: unknown; method: string; path: string };
let sent: Sent[] = [];
let stored: InstrumentProduct[] = [];
let save: () => Response | Promise<Response>;

const portfolio = (): PortfolioResponse => ({
  can_view_confidential: true,
  has_hidden_confidential_lots: false,
  lots: [],
  products: stored,
  rate_tables: [],
  series: [],
});

function show({ canManage = true, currency = 'VND', view = '' } = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NuqsTestingAdapter hasMemory searchParams={view}>
        <InstrumentsWorkspace
          canCreateConfidential
          canManage={canManage}
          currency={currency}
          initialPortfolio={portfolio()}
          wallets={WALLETS}
          wsId="ws-1"
        />
      </NuqsTestingAdapter>
    </QueryClientProvider>
  );
}

const input = (id: string) =>
  document.getElementById(id) as HTMLInputElement | null;
const type = (id: string, value: string) =>
  fireEvent.change(input(id)!, { target: { value } });
const selects = () => [
  ...document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select'),
];
const choose = (select: HTMLSelectElement | undefined, value: string) =>
  fireEvent.change(select!, { target: { value } });
const submit = () => fireEvent.submit(document.querySelector('form')!);
/** The start leads to the first product. Later ones are under Rates. */
function openProducts({ currency = 'VND' } = {}) {
  show({ currency, view: stored.length > 0 ? '?view=rates' : '' });
  fireEvent.click(
    screen.getByText(
      stored.length > 0 ? 'actions.manage_products' : 'actions.add_first_lot'
    )
  );
}
const writes = () => sent.filter((r) => r.method !== 'GET');

beforeEach(() => {
  sent = [];
  stored = [];
  save = () => Response.json({ id: 'p-2' }, { status: 201 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      sent.push({
        body: init?.body ? JSON.parse(String(init.body)) : null,
        method,
        path,
      });
      if (method !== 'GET') return save();
      return path.endsWith('/portfolio')
        ? Response.json(portfolio())
        : Response.json({ lots: [] });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('product form', () => {
  it('leads from the start to the first product, then to the certificate', async () => {
    openProducts();
    expect(screen.getByText('products.first_step')).toBeTruthy();

    // Only a standard wallet in the product's currency can hold it.
    const [wallet] = selects();
    expect([...wallet!.options].map((o) => o.value)).toEqual(['', 'w-vnd']);

    type('pr-issuer', ' Synthetic Bank ');
    type('pr-name', 'Synthetic CD');
    submit();
    expect(writes()).toEqual([]);

    choose(wallet, 'w-vnd');
    type('pr-coupon', '6');
    save = () => {
      stored = [PRODUCT];
      return Response.json(PRODUCT, { status: 201 });
    };
    submit();
    await waitFor(() => expect(input('pr-issuer')).toBeNull());
    expect(writes()).toEqual([
      {
        body: {
          coupon_interval_months: 6,
          currency: 'VND',
          face_value: 100_000_000,
          holding_wallet_id: 'w-vnd',
          issuer_name: 'Synthetic Bank',
          product_name: 'Synthetic CD',
          underlying_term_months: 36,
        },
        method: 'POST',
        path: '/api/v1/workspaces/ws-1/finance/instruments/products',
      },
    ]);

    // The next form opens by itself and says what is still missing.
    await waitFor(() => expect(input('lot-qty')).not.toBeNull());
    expect(screen.getByText('Synthetic Bank · Synthetic CD')).toBeTruthy();
    expect(screen.getByText('dialogs.no_rates')).toBeTruthy();
  });

  it('asks for the face value outside dong and names the currency', () => {
    openProducts({ currency: 'JPY' });
    expect(input('pr-face')?.value).toBe('');
    expect(input('pr-face')?.required).toBe(true);
    expect(screen.getByText(/products.currency_notice.*JPY/)).toBeTruthy();
    expect([...selects()[0]!.options].map((o) => o.value)).toEqual([
      '',
      'w-jpy',
    ]);
  });

  it('says when no wallet can hold a new product', () => {
    openProducts({ currency: 'KRW' });
    expect(screen.getByText(/products.no_wallet.*KRW/)).toBeTruthy();
    submit();
    expect(writes()).toEqual([]);
  });

  it('changes only the names of an existing product', async () => {
    stored = [PRODUCT];
    openProducts();
    type('pr-name', 'Typed for a new product');
    choose(selects()[0], 'p-1');
    expect(input('pr-issuer')?.value).toBe('Synthetic Bank');
    expect(input('pr-name')?.value).toBe('Synthetic CD');
    expect(input('pr-face')).toBeNull();
    expect(selects()).toHaveLength(1);

    type('pr-name', 'Renamed CD');
    submit();
    await waitFor(() => expect(input('pr-name')).toBeNull());
    expect(writes()).toEqual([
      {
        body: {
          id: 'p-1',
          issuer_name: 'Synthetic Bank',
          product_name: 'Renamed CD',
        },
        method: 'PATCH',
        path: '/api/v1/workspaces/ws-1/finance/instruments/products',
      },
    ]);
  });

  it('shows a refusal and keeps what was typed', async () => {
    save = () => Response.json({ message: 'Refused here' }, { status: 400 });
    openProducts();
    type('pr-issuer', 'Synthetic Bank');
    choose(selects()[0], 'w-vnd');
    submit();
    expect(await screen.findByText('Refused here')).toBeTruthy();
    expect(input('pr-issuer')?.value).toBe('Synthetic Bank');
  });

  it.each<[string, () => Response]>([
    [
      'the network drops',
      () => {
        throw new TypeError('Network dropped');
      },
    ],
    [
      'a gateway gives up',
      () => new Response('<html>Gateway timeout</html>', { status: 504 }),
    ],
  ])('reloads the list and warns when %s', async (_name, answer) => {
    save = () => {
      stored = [PRODUCT];
      return answer();
    };
    openProducts();
    type('pr-issuer', 'Synthetic Bank');
    choose(selects()[0], 'w-vnd');
    submit();
    expect(await screen.findByText('products.reply_lost')).toBeTruthy();
    expect(
      await screen.findByText('Synthetic Bank · Synthetic CD')
    ).toBeTruthy();
    expect(input('pr-issuer')?.value).toBe('Synthetic Bank');
    expect(writes()).toHaveLength(1);
  });

  it('is not offered to people who cannot manage finance', () => {
    show({ canManage: false });
    expect(screen.queryByText('actions.manage_products')).toBeNull();
    expect(screen.queryByText(/actions.add/)).toBeNull();
  });
});

describe('messages', () => {
  it('has every product text in English and Vietnamese', () => {
    const keys = [...used]
      .filter((key) => key.startsWith('products.'))
      .map((key) => key.slice('products.'.length))
      .sort();
    for (const messages of [en, vietnamese]) {
      expect(
        Object.keys(messages['finance-instruments'].products).sort()
      ).toEqual(keys);
    }
  });
});
