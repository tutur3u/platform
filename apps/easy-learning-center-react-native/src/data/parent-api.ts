import {
  type Child,
  type ChildDetail,
  FormatError,
  isRecord,
  parseChildDetail,
  parseChildren,
} from './models';
import { type Fetch, OfflineError, send } from './request';

/** Failure classes the contract asks clients to handle separately. */
export type ApiFailure =
  /** 401: missing or expired auth. */
  | 'unauthenticated'
  /** 403: platform refusal. */
  | 'forbidden'
  /** 404 on detail: missing, unlinked, revoked or foreign child. */
  | 'notFound'
  | 'rateLimited'
  | 'invalidRequest'
  /** 5xx, including pending schema. */
  | 'unavailable'
  /** No connection or timeout. */
  | 'offline'
  /** A 2xx body that does not match the contract. */
  | 'malformed';

export class ApiError extends Error {
  constructor(readonly failure: ApiFailure) {
    super(`ApiError(${failure})`);
    this.name = 'ApiError';
  }
}

/** Status mapping that never reads error body text. */
export function failureForStatus(status: number): ApiFailure | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'notFound';
  if (status === 429) return 'rateLimited';
  return status >= 500 ? 'unavailable' : 'invalidRequest';
}

export const CHILDREN_PATH = '/api/v1/partners/easy/parent/children';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Read-only client for EASY parent API v1.
 *
 * Sends only the Bearer token: no cookies, workspace, query or body.
 */
export class ParentApi {
  constructor(
    private readonly options: {
      apiBase: string;
      /** Null when signed out; throws OfflineError if it can't refresh now. */
      token: () => Promise<string | null>;
      fetch: Fetch;
    }
  ) {}

  children(): Promise<Child[]> {
    return this.get(CHILDREN_PATH, parseChildren);
  }

  /** `childId` must be an ID the list returned. */
  async child(childId: string): Promise<ChildDetail> {
    if (!uuid.test(childId)) throw new ApiError('invalidRequest');
    const detail = await this.get(
      `${CHILDREN_PATH}/${childId}`,
      parseChildDetail
    );
    if (detail.child.id.toLowerCase() !== childId.toLowerCase()) {
      throw new ApiError('malformed');
    }
    return detail;
  }

  private async get<T>(
    path: string,
    parse: (json: Record<string, unknown>) => T
  ): Promise<T> {
    try {
      const token = await this.options.token();
      if (token === null) throw new ApiError('unauthenticated');
      const base = this.options.apiBase.replace(/\/+$/, '');
      const response = await send(this.options.fetch, base + path, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      });
      const failure = failureForStatus(response.status);
      if (failure) throw new ApiError(failure);
      const body: unknown = JSON.parse(response.body);
      if (!isRecord(body)) throw new ApiError('malformed');
      return parse(body);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error instanceof OfflineError) throw new ApiError('offline');
      if (error instanceof FormatError || error instanceof SyntaxError) {
        throw new ApiError('malformed');
      }
      throw error;
    }
  }
}
