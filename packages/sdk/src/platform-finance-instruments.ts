import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiQuery,
} from '@tuturuuu/internal-api/client';
import type { TuturuuuUserClient } from './platform';

export class FinanceInstrumentsClient {
  constructor(private readonly client: TuturuuuUserClient) {}

  private api<T>(
    path: string,
    init: { body?: unknown; method?: string; query?: InternalApiQuery } = {}
  ) {
    const apiClient = getInternalApiClient(
      this.client.getFinanceClientOptions()
    );
    return apiClient.json<T>(path, {
      method: init.method,
      query: init.query,
      ...(init.body === undefined
        ? {}
        : {
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(init.body),
          }),
      cache: 'no-store',
    });
  }

  getPortfolio(workspaceId: string, status?: string) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/portfolio`,
      {
        query: status ? { status } : undefined,
      }
    );
  }

  listProducts(workspaceId: string) {
    return this.api<{ products: Record<string, unknown>[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/products`
    );
  }

  createProduct(workspaceId: string, body: Record<string, unknown>) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/products`,
      { method: 'POST', body }
    );
  }

  listSeries(workspaceId: string) {
    return this.api<{ series: Record<string, unknown>[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/series`
    );
  }

  upsertSeries(workspaceId: string, body: Record<string, unknown>) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/series`,
      { method: 'POST', body }
    );
  }

  listRateTables(workspaceId: string, productId?: string) {
    return this.api<{ rate_tables: Record<string, unknown>[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/rate-tables`,
      { query: productId ? { productId } : undefined }
    );
  }

  createRateTable(workspaceId: string, body: Record<string, unknown>) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/rate-tables`,
      { method: 'POST', body }
    );
  }

  activateRateTable(
    workspaceId: string,
    tableId: string,
    effectiveTo?: string
  ) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/rate-tables/${encodePathSegment(tableId)}`,
      { method: 'POST', body: effectiveTo ? { effective_to: effectiveTo } : {} }
    );
  }

  listLots(workspaceId: string, status?: string) {
    return this.api<{ lots: Record<string, unknown>[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots`,
      { query: status ? { status } : undefined }
    );
  }

  getLot(workspaceId: string, lotId: string) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots/${encodePathSegment(lotId)}`
    );
  }

  createLot(workspaceId: string, body: Record<string, unknown>) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots`,
      { method: 'POST', body }
    );
  }

  disposeLot(
    workspaceId: string,
    lotId: string,
    body: Record<string, unknown>
  ) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots/${encodePathSegment(lotId)}/dispose`,
      { method: 'POST', body }
    );
  }

  listCoupons(workspaceId: string, lotId: string) {
    return this.api<{ coupons: Record<string, unknown>[] }>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots/${encodePathSegment(lotId)}/coupons`
    );
  }

  recordCoupon(
    workspaceId: string,
    lotId: string,
    body: Record<string, unknown>
  ) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots/${encodePathSegment(lotId)}/coupons`,
      { method: 'POST', body }
    );
  }

  resolveCouponReview(
    workspaceId: string,
    lotId: string,
    body: Record<string, unknown>
  ) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/lots/${encodePathSegment(lotId)}/coupons`,
      { method: 'PATCH', body }
    );
  }

  getValue(
    workspaceId: string,
    query: {
      on?: string;
      lotId?: string;
      quantity?: string;
      changes?: string;
      curve?: string;
    } = {}
  ) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/value`,
      {
        query,
      }
    );
  }

  optimise(workspaceId: string, body: Record<string, unknown>) {
    return this.api<Record<string, unknown>>(
      `/api/v1/workspaces/${encodePathSegment(workspaceId)}/finance/instruments/optimise`,
      { method: 'POST', body }
    );
  }
}
