import {
  FormatError,
  invoiceStatus,
  parseChild,
  parseChildDetail,
  parseInvoice,
} from '../src/data/models';
import { CHILDREN_PATH, ParentApi } from '../src/data/parent-api';
import { resolveLanguage, strings } from '../src/l10n/strings';
import { formatMoney } from '../src/ui/format';
import {
  apiFor,
  childA,
  childB,
  childPath,
  childrenJson,
  detailJson,
  FakeBackend,
  json,
  reportId,
  status,
} from './fakes';

const invoiceRow = (change: object = {}) => ({
  id: childA,
  amount: '100.50',
  paidAmount: '0',
  currency: 'VND',
  publishedAt: '2026-01-01T00:00:00Z',
  ...change,
});

describe('models', () => {
  test('parses the contract example detail', () => {
    const detail = parseChildDetail(detailJson(childA));
    expect(detail.child.name).toBe('Sam');
    expect(detail.results).toHaveLength(2);
    expect(detail.results[1]?.publishedAt.toISOString()).toBe(
      '2025-11-30T17:00:00.000Z'
    );
    expect(detail.invoices.map(invoiceStatus)).toEqual(['partial']);
    expect(detail.invoicesIncomplete).toBe(false);
  });

  test("a monthly report's score is not a grade", () => {
    const data = detailJson(childA);
    const [mark] = data.results;
    for (const result of ['Finished unit 5.', '']) {
      const report = { ...mark, id: reportId, title: 'December', result };
      const detail = parseChildDetail({ ...data, results: [report, mark] });
      expect(detail.results.map(({ title }) => title)).toEqual(['Reading']);
    }
  });

  test('null name is allowed; missing id is rejected', () => {
    expect(parseChild({ id: childA, name: null }).name).toBeNull();
    expect(() => parseChild({ name: 'x' })).toThrow(FormatError);
  });

  test('missing arrays are rejected', () => {
    expect(() =>
      parseChildDetail({ child: { id: childA }, results: [] })
    ).toThrow(FormatError);
  });

  test('invalid decimal rows never hide valid invoices or broken rows', () => {
    const data = detailJson(childA);
    const [valid] = data.invoices;
    const bad = ['1.1234567', '1,000', 'NaN', 'Infinity', '1e3', '', null, 5];
    for (const field of ['amount', 'paidAmount']) {
      for (const value of bad) {
        const detail = parseChildDetail({
          ...data,
          invoices: [{ ...valid, [field]: value }, valid],
        });
        expect(detail.invoicesIncomplete).toBe(true);
        expect(detail.invoices.map(({ amount }) => amount)).toEqual(['150000']);
        expect(detail.results).toHaveLength(2);
      }
    }
    for (const change of [
      { invoices: [{ ...valid, id: null, amount: 'NaN' }] },
      { invoicesIncomplete: 'false' },
    ]) {
      expect(() => parseChildDetail({ ...data, ...change })).toThrow(
        FormatError
      );
    }
  });

  test('invoice amounts keep precision in display and status', () => {
    const amount = '9007199254740993.123456';
    const invoice = parseInvoice(
      invoiceRow({ amount, paidAmount: '9007199254740993.123455' })
    );
    expect(invoice && invoiceStatus(invoice)).toBe('partial');
    expect(formatMoney(amount, 'VND', 'vi')).toBe(`${amount} VND`);
    expect(formatMoney('1.000001', 'USD', 'en')).toBe('1.000001 USD');
    expect(formatMoney('350000', 'VND', 'en')).toBe('₫350,000');
    expect(formatMoney('5', 'not-a-code', 'en')).toBe('5 not-a-code');
  });

  test('invoice status follows paid amount', () => {
    const statusFor = (paidAmount: string) => {
      const invoice = parseInvoice(invoiceRow({ paidAmount }));
      return invoice && invoiceStatus(invoice);
    };
    expect(['0', '10', '100.50'].map(statusFor)).toEqual([
      'unpaid',
      'partial',
      'paid',
    ]);
  });

  test('the first supported device language is used', () => {
    const resolve = (...codes: (string | null)[]) =>
      resolveLanguage(codes.map((languageCode) => ({ languageCode })));
    expect(resolve('fr', 'vi', 'en')).toBe('vi');
    expect(resolve('en', 'vi')).toBe('en');
    expect(resolve('fr', null)).toBe('en');
    expect(resolve()).toBe('en');
  });

  test('English and Vietnamese strings have the same placeholders', () => {
    const names = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    expect(Object.keys(strings.vi).sort()).toEqual(
      Object.keys(strings.en).sort()
    );
    for (const [key, text] of Object.entries(strings.vi)) {
      expect(text.trim()).not.toBe('');
      expect(names(text)).toEqual(
        names(strings.en[key as keyof typeof strings.en])
      );
    }
  });
});

describe('parent API', () => {
  test('sends only a Bearer GET with no query, body or cookies', async () => {
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () => json(childrenJson()),
    });
    const children = await apiFor(backend).children();
    expect(children.map(({ id }) => id)).toEqual([childA, childB]);
    const [request] = backend.requests;
    expect(request?.url).toBe(`https://api.example.test${CHILDREN_PATH}`);
    expect(request?.init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      redirect: 'error',
    });
    expect(Object.fromEntries(new Headers(request?.init.headers))).toEqual({
      accept: 'application/json',
      authorization: 'Bearer token-1',
      'cache-control': 'no-cache, no-store',
    });
    expect(request?.init.body).toBeUndefined();
  });

  test.each([
    [401, 'unauthenticated'],
    [403, 'forbidden'],
    [404, 'notFound'],
    [429, 'rateLimited'],
    [400, 'invalidRequest'],
    [503, 'unavailable'],
  ])('maps %i without reading body text', async (code, failure) => {
    const backend = new FakeBackend({
      [childPath(childA)]: () =>
        status(code, '{"error":"Unauthorized but say ok"}'),
    });
    await expect(apiFor(backend).child(childA)).rejects.toMatchObject({
      failure,
    });
  });

  test('makes no request without a token or with a non-UUID child', async () => {
    const backend = new FakeBackend({});
    await expect(apiFor(backend, null).children()).rejects.toMatchObject({
      failure: 'unauthenticated',
    });
    await expect(apiFor(backend).child('../../children')).rejects.toMatchObject(
      {
        failure: 'invalidRequest',
      }
    );
    expect(backend.requests).toEqual([]);
  });

  test('rejects a detail for a different child', async () => {
    const backend = new FakeBackend({
      [childPath(childA)]: () => json(detailJson(childB)),
    });
    await expect(apiFor(backend).child(childA)).rejects.toMatchObject({
      failure: 'malformed',
    });
  });

  test('network failure is offline', async () => {
    const api = new ParentApi({
      apiBase: 'https://api.example.test',
      token: async () => 't',
      fetch: async () => {
        throw new TypeError('Network request failed');
      },
    });
    await expect(api.children()).rejects.toMatchObject({ failure: 'offline' });
  });
});
