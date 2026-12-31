// An in-memory server with the shape of the account routes the app uses.
// Synthetic fixtures only. No real people or accounts.
import type { Fetch } from '../src/data/request';
import {
  FakeBackend,
  type FakeResponse,
  headersOf,
  json,
  twoWorkspaces,
} from './fakes';

const DATES = '/api/v1/users/calendar-settings';
const PROFILE = '/api/v1/users/me/profile';
const FULL_NAME = '/api/v1/users/me/full-name';

type Body = Record<string, unknown>;
export type AccountRequest = { method: string; path: string; body: Body };

export class AccountServer extends FakeBackend {
  dates: Body = {
    timezone: 'auto',
    first_day_of_week: 'auto',
    time_format: 'auto',
  };
  profile: Body = {
    id: 'user-1',
    email: 'p@example.test',
    display_name: 'Robin',
    full_name: 'Robin Example',
    avatar_url: null,
  };
  /** Answers instead of, or around, the normal answer. */
  rule:
    | ((
        request: AccountRequest,
        next: () => FakeResponse
      ) => FakeResponse | Promise<FakeResponse>)
    | null = null;

  constructor() {
    super(twoWorkspaces().routes);
  }

  /** Every change the server was asked for, in order. */
  readonly changes: Omit<AccountRequest, 'method'>[] = [];

  override readonly fetch: Fetch = async (url, init) => {
    const path = url.replace(/^https:\/\/[^/]+/, '');
    this.requests.push({ path, url, init });
    const request = {
      method: String(init.method),
      path,
      body: (init.body ? JSON.parse(String(init.body)) : {}) as Body,
    };
    if (request.method !== 'GET') {
      this.changes.push({ path, body: request.body });
    }
    const next = () => this.answer(request);
    const answer = this.rule ? await this.rule(request, next) : next();
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  private answer({ method, path, body }: AccountRequest): FakeResponse {
    const change = method === 'PATCH';
    switch (path) {
      case DATES:
        if (change) Object.assign(this.dates, body);
        return json(this.dates);
      case PROFILE:
      case FULL_NAME:
        if (!change) return json(this.profile);
        Object.assign(this.profile, body);
        return json({ message: 'ok' });
      default:
        return this.routes[path]?.() ?? json({}, 404);
    }
  }
}
