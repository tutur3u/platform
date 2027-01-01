import {
  asNonEmptyTrimmedString,
  isRecord,
  type JsonRecord,
} from '../logic/shared/json';
import { parseTimestamp } from '../logic/shared/zonedTime';
import type { ServerAccess } from './workspace-access';
import { RequestError, WorkspaceRequests } from './workspace-requests';

const PATH = '/api/v1/desktop/canary-invitation';

/** The only state that each answer belongs to. */
export const ANSWERS = {
  accept: 'invited',
  decline: 'invited',
  leave: 'active',
} as const;
export type CanaryAnswer = keyof typeof ANSWERS;

export interface CanaryInvitation {
  readonly id: string;
  /** Null for a state that this version does not know. */
  readonly state: 'invited' | 'active' | null;
  readonly respondBy: Date | null;
  readonly endsAt: Date;
  /** False while Canary can neither be used nor accepted. */
  readonly available: boolean;
  /** What the server accepts now. */
  readonly answers: readonly CanaryAnswer[];
}

/** What one account may do with the test version of the Mac app. */
export interface CanaryStatus {
  /** Through what it may use Canary right now. */
  readonly access: 'team' | 'invitation' | null;
  /** Null without an open one. The server never tells why. */
  readonly invitation: CanaryInvitation | null;
}

/** Every call stops with `stopped` once `signal` is aborted. */
export interface CanaryInvitationService {
  status(signal: AbortSignal): Promise<CanaryStatus>;
  /** Answers with what holds after it. `conflict` when the state is another. */
  answer(
    id: string,
    answer: CanaryAnswer,
    signal: AbortSignal
  ): Promise<CanaryStatus>;
}

/** The invitation of `userId` to desktop Canary. */
export class CanaryInvitationApi implements CanaryInvitationService {
  private readonly requests: WorkspaceRequests;

  constructor(
    server: ServerAccess,
    private readonly userId: string
  ) {
    this.requests = new WorkspaceRequests({ ...server, base: server.apiBase });
  }

  async status(signal: AbortSignal) {
    const status = this.statusOf(
      await this.requests.read(`${PATH}/status`, signal)
    );
    if (!status) throw new RequestError('malformed');
    return status;
  }

  async answer(id: string, answer: CanaryAnswer, signal: AbortSignal) {
    const { body } = await this.requests.write(
      'POST',
      `${PATH}/answer`,
      { id, action: answer, expectedState: ANSWERS[answer] },
      signal
    );
    const status = this.statusOf(body.status);
    if (!status) throw new RequestError('unconfirmed');
    return status;
  }

  /** Null for what cannot be read, and for what belongs to another account. */
  private statusOf(value: unknown): CanaryStatus | null {
    if (!isRecord(value) || value.accountId !== this.userId) return null;
    const { access, invitation } = value;
    const open = invitation === null ? null : invitationOf(invitation);
    if (open === undefined) return null;
    return {
      access: access === 'team' || access === 'invitation' ? access : null,
      invitation: open,
    };
  }
}

function invitationOf(value: unknown): CanaryInvitation | undefined {
  if (!isRecord(value)) return undefined;
  const id = asNonEmptyTrimmedString(value.id);
  const endsAt = dateOf(value, 'endsAt');
  if (!id || !endsAt) return undefined;
  const state =
    value.state === 'invited' || value.state === 'active' ? value.state : null;
  const listed = Array.isArray(value.actions) ? value.actions : [];
  return {
    id,
    state,
    respondBy: dateOf(value, 'respondBy'),
    endsAt,
    available: value.available === true,
    answers: (Object.keys(ANSWERS) as CanaryAnswer[]).filter(
      (answer) => ANSWERS[answer] === state && listed.includes(answer)
    ),
  };
}

function dateOf(row: JsonRecord, key: string): Date | null {
  const text = asNonEmptyTrimmedString(row[key]);
  return text ? parseTimestamp(text) : null;
}
