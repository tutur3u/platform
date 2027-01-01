// A server that holds one account's invitation to desktop Canary.
// Synthetic fixtures only. No real people, accounts or invitations.
import { AccountServer } from './account-settings-server';
import { type FakeResponse, json } from './fakes';

const STATUS = '/api/v1/desktop/canary-invitation/status';
const ANSWER = '/api/v1/desktop/canary-invitation/answer';

type Body = Record<string, unknown>;

export const invited = (extra: Body = {}): Body => ({
  id: 'invitation-1',
  state: 'invited',
  respondBy: '2027-01-08T10:00:00Z',
  endsAt: '2027-03-01T10:00:00Z',
  available: true,
  actions: ['accept', 'decline'],
  ...extra,
});
export const active = (extra: Body = {}): Body =>
  invited({ state: 'active', actions: ['leave'], ...extra });

export class CanaryServer extends AccountServer {
  accountId = 'user-1';
  access: string | null = null;
  invitation: Body | null = invited();
  /** Answers instead of, or around, the routes of the invitation. */
  canaryRule:
    | ((
        path: string,
        next: () => FakeResponse
      ) => FakeResponse | Promise<FakeResponse>)
    | null = null;

  constructor() {
    super();
    this.rule = ({ path, body }, next) => {
      if (path !== STATUS && path !== ANSWER) return next();
      const handle = () =>
        path === STATUS ? json(this.status()) : this.take(body);
      return this.canaryRule ? this.canaryRule(path, handle) : handle();
    };
  }

  /** What the person answered, in order. */
  get answers(): Body[] {
    return this.changes
      .filter(({ path }) => path === ANSWER)
      .map(({ body }) => body);
  }

  get canaryRequests() {
    return this.requests.filter(
      ({ path }) => path === STATUS || path === ANSWER
    );
  }

  private status = (): Body => ({
    accountId: this.accountId,
    access: this.access,
    invitation: this.invitation,
  });

  /** As the table of the contract says. */
  private take({ id, action, expectedState }: Body): FakeResponse {
    const wanted = action === 'leave' ? 'active' : 'invited';
    if (
      !['accept', 'decline', 'leave'].includes(String(action)) ||
      expectedState !== wanted
    ) {
      return json({}, 400);
    }
    const { invitation } = this;
    const refuse = (code: string) => json({ code, status: this.status() }, 409);
    if (action === 'accept') {
      if (!invitation || invitation.id !== id) return refuse('changed');
      if (!invitation.available) return refuse('unavailable');
      // Also a repeat of what this account accepted already.
      this.invitation = active({ id });
      this.access ??= 'invitation';
      return json({ outcome: 'accepted', status: this.status() });
    }
    if (invitation) {
      if (invitation.id !== id || invitation.state !== wanted) {
        return refuse('changed');
      }
      this.invitation = null;
      if (this.access === 'invitation') this.access = null;
    }
    const outcome = action === 'leave' ? 'left' : 'declined';
    return json({ outcome, status: this.status() });
  }
}

export const isAnswer = (path: string) => path === ANSWER;
