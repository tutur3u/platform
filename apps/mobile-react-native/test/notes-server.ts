// An in-memory server with the shape of the notes route the app uses.
// Synthetic fixtures only. No real people, IDs or notes.
import type { Fetch } from '../src/data/request';
import type { WorkspaceAccess } from '../src/data/workspace-access';
import { FakeChallenge, type FakeResponse, headersOf, json } from './fakes';

export const ME = 'user-1';
export const OTHER = 'user-2';
export const WS = 'ws-1';

export type NoteRow = Record<string, unknown> & {
  id: string;
  archived: boolean;
  updated_at: string | null;
};
type Rule = (
  url: URL,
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
  readonly urls: string[] = [];
  rule: Rule | null = null;
  readonly sessionEnded = jest.fn();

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
    return {
      apiBase: 'https://platform.example.test',
      tasksBase: 'https://tasks.example.test/',
      calendarBase: 'https://calendar.example.test/',
      token: async () => 'token-1',
      fetch: this.fetch,
      challenge: new FakeChallenge(),
      newId: () => 'operation-1',
      userId: ME,
      signal: new AbortController().signal,
      sessionEnded: this.sessionEnded,
    };
  }

  private readonly fetch: Fetch = async (address) => {
    const url = new URL(address);
    this.urls.push(address);
    const next = () => this.answer(url);
    const answer = this.rule ? await this.rule(url, next) : next();
    return {
      status: answer.status,
      headers: headersOf(answer.headers),
      text: async () => answer.body,
    } as Response;
  };

  private answer(url: URL): FakeResponse {
    if (url.pathname !== `/api/v1/workspaces/${WS}/notes`) return json({}, 404);
    const archived = /^(1|true)$/.test(url.searchParams.get('archived') ?? '');
    return json(this.rows.filter((row) => row.archived === archived));
  }
}
