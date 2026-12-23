// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../messages/en.json';
import vietnamese from '../../../messages/vi.json';
import type { AmountProblem } from './amount-text';
import {
  AddLotDialog,
  ProductDialog,
  RecordCouponDialog,
  SellLotDialog,
} from './instrument-dialogs';
import { OptimiserView } from './optimiser-view';
import { flatRates } from './rate-table.fixture';
import type {
  InstrumentLotRow,
  InstrumentProduct,
  WalletOption,
} from './types';

vi.mock(
  '@tuturuuu/ui/finance/shared/charts/use-finance-confidential-visibility',
  () => ({
    FINANCE_HIDDEN_AMOUNT: '••••••',
    useFinanceConfidentialVisibility: () => ({ isConfidential: false }),
  })
);

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

type Language = 'en' | 'vi';
const TEXTS = {
  en: en['finance-instruments'],
  vi: vietnamese['finance-instruments'],
};
const PRODUCT: InstrumentProduct = {
  currency: 'VND',
  day_count_basis: 365,
  face_value: 100_000_000,
  id: 'p-1',
  issuer_name: 'Synthetic Bank',
  product_name: 'Synthetic CD',
  rounding_mode: 'half_up',
};
const LOT: InstrumentLotRow = {
  bank_reference: null,
  coupons: [],
  disposals: [],
  face_value: 100_000_000,
  id: 'lot-1',
  is_confidential: false,
  is_redacted: false,
  parent_lot_id: null,
  product_id: 'p-1',
  purchase_date: '2026-06-01',
  quantity: 3,
  rate_table_id: 't-1',
  seller_name: null,
  series_id: null,
  status: 'holding',
  tier_index: 0,
  underlying_series: null,
};
const WALLETS: WalletOption[] = [
  { currency: 'VND', id: 'w-1', name: 'Dong', type: 'STANDARD' },
];

let writes: Array<Record<string, unknown>> = [];
let answer: () => Promise<Response>;
const closed = vi.fn();
const refreshed = vi.fn(async () => {});

const FORMS = {
  interest: {
    box: 'cp-amt',
    field: 'amount_per_certificate',
    ui: (
      <RecordCouponDialog
        lot={LOT}
        onOpenChange={closed}
        onRecorded={refreshed}
        products={[PRODUCT]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    ),
  },
  purchase: {
    box: 'lot-price-paid',
    field: 'price_paid',
    ui: (
      <AddLotDialog
        canCreateConfidential
        onCreated={refreshed}
        onOpenChange={closed}
        open
        products={[PRODUCT]}
        rateTables={[flatRates('p-1')]}
        series={[]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    ),
  },
  sale: {
    box: 'sell-received',
    field: 'received_amount',
    ui: (
      <SellLotDialog
        lot={LOT}
        onOpenChange={closed}
        onSold={refreshed}
        products={[PRODUCT]}
        wallets={WALLETS}
        wsId="ws-1"
      />
    ),
  },
} as const;
type FormName = keyof typeof FORMS;
const NAMES = Object.keys(FORMS) as FormName[];

const box = (id: string) => document.getElementById(id) as HTMLInputElement;
const alert = () => screen.queryByRole('alert')?.textContent ?? null;

function show(ui: ReactNode, language: Language) {
  render(
    <NextIntlClientProvider
      locale={language}
      messages={{ 'finance-instruments': TEXTS[language] }}
      timeZone="Asia/Ho_Chi_Minh"
    >
      <QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>
    </NextIntlClientProvider>
  );
}

async function open(name: FormName, language: Language) {
  show(FORMS[name].ui, language);
  if (name === 'sale') {
    await screen.findByText(TEXTS[language].dialogs.expected_proceeds);
  }
}

const HOW = {
  pasted: (id: string, text: string) => {
    fireEvent.focus(box(id));
    fireEvent.paste(box(id));
    fireEvent.change(box(id), { target: { value: text } });
  },
  typed: (id: string, text: string) => {
    fireEvent.focus(box(id));
    for (const character of text) {
      fireEvent.change(box(id), {
        target: { value: box(id).value + character },
      });
    }
  },
};

/** A click on Save: the box is left first, then the form is sent. */
async function save(id: string) {
  fireEvent.blur(box(id));
  fireEvent.submit(document.querySelector('form')!);
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  writes = [];
  closed.mockClear();
  refreshed.mockClear();
  answer = async () => Response.json({ id: 'x' }, { status: 201 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        writes.push(JSON.parse(String(init.body)));
        return answer();
      }
      const breakdown = {
        couponsNetted: 0,
        daysHeld: 200,
        principal: 300_000_000,
        proceeds: 312_000_000,
        quantity: 3,
        rate: 800,
        tableReturn: 12_000_000,
      };
      return Response.json({
        asOf: '2026-12-22',
        lots: [{ breakdown, lotId: 'lot-1', quantity: 3 }],
      });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(['typed', 'pasted'] as const)('an amount that is %s', (how) => {
  it.each<[Language, string, number]>([
    ['en', '203000000', 203_000_000],
    ['en', '203,000,000', 203_000_000],
    ['en', '203.000.000', 203_000_000],
    ['en', '250,000', 250_000],
    ['vi', '203000000', 203_000_000],
    ['vi', '203.000.000', 203_000_000],
    ['vi', '203,000,000', 203_000_000],
    ['vi', '203.000.000 ₫', 203_000_000],
    ['vi', '250.000', 250_000],
  ])('is sent as it reads: %s %s', async (language, text, amount) => {
    for (const name of NAMES) {
      const { box: id, field } = FORMS[name];
      writes = [];
      await open(name, language);
      HOW[how](id, text);
      // The amount to be sent stands under the box before Save.
      const written = new Intl.NumberFormat(language).format(amount);
      const line = document.getElementById(`${id}-line`)?.textContent;
      expect(line, name).toContain(written);
      await save(id);
      expect(writes, name).toHaveLength(1);
      expect(writes[0]?.[field], name).toBe(amount);
      cleanup();
    }
  });

  it.each<[Language, string, AmountProblem]>([
    ['en', '250.000', 'two_ways'],
    ['en', '100.004', 'two_ways'],
    ['en', '12.5', 'decimals'],
    ['en', '203,000,000.00', 'decimals'],
    ['en', '203.000.000,00', 'decimals'],
    ['en', '12.0000000000000000001', 'decimals'],
    ['en', '0', 'not_positive'],
    ['en', '-5', 'not_positive'],
    ['en', '-203000000', 'not_positive'],
    ['en', '1e3', 'unreadable'],
    ['en', '1e9', 'unreadable'],
    ['en', '99999999999999999999', 'too_large'],
    ['vi', '250,000', 'two_ways'],
    ['vi', '1.5', 'decimals'],
    ['vi', '1,5', 'decimals'],
    ['vi', '203,000,000.00', 'decimals'],
    ['vi', '0', 'not_positive'],
    ['vi', '-203000000', 'not_positive'],
    ['vi', '1e9', 'unreadable'],
  ])('is refused and stays visible: %s %s', async (language, text, problem) => {
    for (const name of NAMES) {
      const { box: id } = FORMS[name];
      await open(name, language);
      HOW[how](id, text);
      await save(id);
      expect(writes, name).toEqual([]);
      const marks = /[.,]/gu;
      expect(box(id).value.replace(marks, '')).toBe(text.replace(marks, ''));
      expect(box(id).getAttribute('aria-invalid')).toBe('true');
      const reason = TEXTS[language].amounts[problem];
      expect(document.getElementById(`${id}-line`)?.textContent).toBe(reason);
      expect(alert()).toBe(reason);
      // Saving once more changes nothing.
      await save(id);
      expect(writes, name).toEqual([]);
      cleanup();
    }
  });
});

describe('an empty amount box', () => {
  it('sends no price and no bank figure, and is refused for interest', async () => {
    await open('purchase', 'en');
    await save('lot-price-paid');
    expect(writes[0]).not.toHaveProperty('price_paid');
    cleanup();

    writes = [];
    await open('sale', 'en');
    await save('sell-received');
    expect(writes[0]?.received_amount).toBeNull();
    cleanup();

    writes = [];
    await open('interest', 'en');
    await save('cp-amt');
    expect(writes).toEqual([]);
    expect(alert()).toBe(TEXTS.en.amounts.not_positive);
  });

  it('is empty again once a refused amount is deleted by hand', async () => {
    await open('purchase', 'en');
    HOW.typed('lot-price-paid', '0');
    await save('lot-price-paid');
    expect(writes).toEqual([]);
    fireEvent.change(box('lot-price-paid'), { target: { value: '' } });
    await save('lot-price-paid');
    expect(writes).toHaveLength(1);
    expect(writes[0]).not.toHaveProperty('price_paid');
  });
});

describe('the other amount boxes', () => {
  it.each(['en', 'vi'] as const)(
    'read cash for the plan the same way: %s',
    async (language) => {
      answer = async () =>
        Response.json({ message: 'Synthetic refusal' }, { status: 400 });
      show(<OptimiserView currency="VND" lots={[]} wsId="ws-1" />, language);
      fireEvent.click(screen.getByText(TEXTS[language].plan.change));
      expect(box('opt-need-date').required).toBe(false);
      const other = language === 'en' ? '250.000' : '250,000';
      HOW.pasted('opt-cash-need', other);
      await save('opt-cash-need');
      expect(writes).toEqual([]);
      expect(alert()).toBe(TEXTS[language].amounts.two_ways);

      // Without its date the amount would be left out, so the date is asked.
      HOW.pasted('opt-cash-need', '203.000.000');
      expect(box('opt-need-date').validity.valueMissing).toBe(true);
      fireEvent.change(box('opt-need-date'), {
        target: { value: '2027-03-01' },
      });
      await save('opt-cash-need');
      expect(writes[0]?.cash_need).toEqual({
        amount: 203_000_000,
        date: '2027-03-01',
      });
    }
  );

  it.each(['en', 'vi'] as const)(
    'read the face value the same way: %s',
    async (language) => {
      const wallet = { ...WALLETS[0]!, id: 'only' };
      show(
        <ProductDialog
          currency="VND"
          onOpenChange={closed}
          onSaved={refreshed}
          open
          products={[]}
          wallets={[wallet]}
          wsId="ws-1"
        />,
        language
      );
      expect(box('pr-face').value).toBe(
        new Intl.NumberFormat(language).format(100_000_000)
      );
      HOW.pasted('pr-face', language === 'en' ? '100.000' : '100,000');
      fireEvent.blur(box('pr-face'));
      expect(document.getElementById('pr-face-line')?.textContent).toBe(
        TEXTS[language].amounts.two_ways
      );
    }
  );
});

describe('a reply that gets lost', () => {
  const LOST = () => Promise.reject(new TypeError('Failed to fetch'));
  const ENTRY = { interest: '4000000', purchase: '101000000', sale: '' };

  it.each(NAMES)(
    'says so and keeps the id when the form is opened again: %s',
    async (name) => {
      const { box: id } = FORMS[name];
      const enter = async (amount: string) => {
        await open(name, 'en');
        if (amount) HOW.typed(id, amount);
        await save(id);
      };
      answer = LOST;
      await enter(ENTRY[name]);
      await waitFor(() => expect(alert()).toBe(TEXTS.en.errors.reply_lost));
      expect(closed).not.toHaveBeenCalled();
      // The list behind the form is read again, so it can be checked.
      expect(refreshed).toHaveBeenCalledTimes(1);
      await save(id);
      cleanup();

      // Another entry is not mistaken for the one without a reply.
      await enter('312000001');
      cleanup();

      // The server knows the id: nothing is added, and the form says so.
      answer = async () => Response.json({ id: 'x' }, { status: 200 });
      await enter(ENTRY[name]);
      await waitFor(() => expect(alert()).toBe(TEXTS.en.errors.saved_earlier));
      expect(closed).not.toHaveBeenCalled();

      // Saving the same once more is then meant as another one.
      answer = async () => Response.json({ id: 'y' }, { status: 201 });
      await save(id);
      await waitFor(() => expect(closed).toHaveBeenCalledWith(false));

      const [first, again, other, reopened, another] = writes.map((w) => w.id);
      expect(again).toBe(first);
      expect(other).not.toBe(first);
      expect(reopened).toBe(first);
      expect(another).not.toBe(first);
    }
  );

  it.each(['en', 'vi'] as const)(
    'does not stop an entry that was changed afterwards: %s',
    async (language) => {
      const enter = async (amount: string) => {
        HOW.pasted('cp-amt', amount);
        await save('cp-amt');
      };
      await open('interest', language);
      answer = LOST;
      // Its own amount, since a lost entry is remembered between the runs.
      await enter(language === 'en' ? '5000000' : '5500000');

      // The first entry was saved after all, so its id is taken.
      answer = async () =>
        Response.json({ message: 'Idempotency key conflict' }, { status: 409 });
      await enter('6000000');
      await waitFor(() =>
        expect(alert()).toBe(TEXTS[language].errors.idempotency_conflict)
      );
      expect(closed).not.toHaveBeenCalled();

      answer = async () => Response.json({ id: 'x' }, { status: 201 });
      await save('cp-amt');
      await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
      const [first, refused, saved] = writes;
      expect(refused?.id).toBe(first?.id);
      expect(saved?.id).not.toBe(first?.id);
      expect(saved?.amount_per_certificate).toBe(6_000_000);
    }
  );

  it('does not get stuck when that reply is lost as well', async () => {
    const enter = async (amount: string) => {
      HOW.pasted('cp-amt', amount);
      await save('cp-amt');
    };
    await open('interest', 'en');
    answer = LOST;
    await enter('5100000');
    await enter('5200000');
    answer = async () =>
      Response.json({ message: 'Idempotency key conflict' }, { status: 409 });
    await save('cp-amt');
    answer = async () => Response.json({ id: 'x' }, { status: 201 });
    await save('cp-amt');
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    const [first, second, refused, saved] = writes.map((write) => write.id);
    expect([second, refused]).toEqual([first, first]);
    expect(saved).not.toBe(first);
  });

  it('frees the id once another entry was saved with it', async () => {
    await open('interest', 'en');
    answer = LOST;
    HOW.pasted('cp-amt', '7000000');
    await save('cp-amt');
    answer = async () => Response.json({ id: 'x' }, { status: 201 });
    HOW.pasted('cp-amt', '8000000');
    await save('cp-amt');
    await waitFor(() => expect(closed).toHaveBeenCalledWith(false));
    cleanup();

    await open('interest', 'en');
    HOW.pasted('cp-amt', '7000000');
    await save('cp-amt');
    const [lost, saved, entered] = writes.map((write) => write.id);
    expect(saved).toBe(lost);
    expect(entered).not.toBe(lost);
  });

  it('is not assumed when the server refuses the entry', async () => {
    answer = async () =>
      Response.json({ code: 'price_paid_uneven' }, { status: 400 });
    await open('purchase', 'en');
    await save('lot-price-paid');
    await waitFor(() =>
      expect(alert()).toBe(TEXTS.en.errors.price_paid_uneven)
    );
    expect(refreshed).not.toHaveBeenCalled();
    cleanup();

    answer = async () => new Response('Bad gateway', { status: 502 });
    await open('purchase', 'en');
    await save('lot-price-paid');
    await waitFor(() => expect(alert()).toBe(TEXTS.en.errors.reply_lost));
    cleanup();

    // The server failed and cannot tell either.
    answer = async () =>
      Response.json(
        { message: 'Unable to complete instrument operation' },
        { status: 500 }
      );
    await open('purchase', 'en');
    await save('lot-price-paid');
    await waitFor(() => expect(alert()).toBe(TEXTS.en.errors.reply_lost));
  });
});
