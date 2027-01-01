// An in-memory server with the shape of the notes route the app uses.
// Synthetic fixtures only. No real people, IDs or notes.
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import type { Fetch } from '../src/data/request';
import type { WorkspaceAccess } from '../src/data/workspace-access';
import type { NoteOffers } from '../src/data/note-offers';
import { FakeChallenge, type FakeResponse, headersOf, json } from './fakes';
import { FakeEntry } from './kept-entry';

export const ME = 'user-1';
export const OTHER = 'user-2';
export const WS = 'ws-1';

export type NoteRow = Record<string, unknown> & {
  id: string;
  archived: boolean;
  updated_at: string | null;
};
export type NoteRequest = {
  readonly method: string;
  readonly url: URL;
  readonly body: Record<string, unknown>;
};
/** For the tests of what is not offered yet. */
export const everyOffer: NoteOffers = { change: true, remove: true };
type Rule = (
  request: NoteRequest,
  next: () => FakeResponse
) => FakeResponse | Promise<FakeResponse>;

export const text = (words: string, ...marks: object[]) => ({
  type: 'text',
  text: words,
  ...(marks.length > 0 && { marks }),
});
export const node = (type: string, content: object[] = [], attrs?: object) => ({
  type,
  content,
  ...(attrs && { attrs }),
});
export const paragraph = (words: string) => node('paragraph', [text(words)]);
export const doc = (...content: object[]) => ({ type: 'doc', content });

export class NotesServer {
  now = new Date('2026-06-10T05:00:00Z');
  rows: NoteRow[] = [];
  readonly requests: NoteRequest[] = [];
  rule: Rule | null = null;
  readonly sessionEnded = jest.fn();

  get writes(): NoteRequest[] {
    return this.requests.filter(({ method }) => method !== 'GET');
  }

  note(id: string, extra: object = {}): NoteRow {
    const row = {
      id,
      ws_id: WS,
      creator_id: ME,
      title: `Note ${id}`,
      content: doc(paragraph(`Text of ${id}`)),
      archived: false,
      deleted: false,
      created_at: '2026-06-01T00:00:00+00:00',
      updated_at: '2026-06-10T04:00:00+00:00',
      ...extra,
    };
    this.rows.push(row);
    return row;
  }

  /** What the shell hands to a feature. */
  access(): WorkspaceAccess {
    let ids = 0;
    return {
      apiBase: 'https://platform.example.test',
      tasksBase: 'https://tasks.example.test/',
      financeBase: 'https://finance.example.test/',
      calendarBase: 'https://calendar.example.test/',
      token: async () => 'token-1',
      fetch: this.fetch,
      challenge: new FakeChallenge(),
      newId: () => `note-${++ids}`,
      keptAdds: new KeptAdds(new FakeEntry()),
      keptEntries: new KeptEntries(new FakeEntry()),
      userId: ME,
      signal: new AbortController().signal,
      sessionEnded: this.sessionEnded,
    };
  }

  private readonly fetch: Fetch = async (address, init) => {
    const request = {
      method: String(init.method),
      url: new URL(address),
      body: init.body ? JSON.parse(String(init.body)) : {},
    };
    this.requests.push(request);
    const next = () => this.answer(request);
    const answer = this.rule ? await this.rule(request, next) : next();
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  private answer({ method, url, body }: NoteRequest): FakeResponse {
    const [, id] =
      new RegExp(`^/api/v1/workspaces/${WS}/notes(?:/(.+))?$`).exec(
        url.pathname
      ) ?? [];
    const row = this.rows.find((item) => item.id === (id ?? body.id));
    switch (`${method} ${id ? 'one' : 'all'}`) {
      case 'GET all': {
        const archived = url.searchParams.get('archived') === 'true';
        return json(this.rows.filter((item) => item.archived === archived));
      }
      case 'POST all':
        return row
          ? json(row)
          : json(
              this.note(String(body.id), { ...body, updated_at: this.stamp() }),
              201
            );
      case 'PUT one':
        return row
          ? json(Object.assign(row, body, { updated_at: this.stamp() }))
          : json({ error: 'Note not found' }, 404);
      case 'DELETE one':
        this.rows = this.rows.filter((item) => item !== row);
        return json({ success: true });
      default:
        return json({}, 404);
    }
  }

  /** Moves on by a moment, so that no two changes carry the same time. */
  private stamp(): string {
    this.now = new Date(this.now.getTime() + 1);
    return this.now.toISOString();
  }
}
