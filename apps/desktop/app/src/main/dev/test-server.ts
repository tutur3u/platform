import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { dirname } from 'node:path';
import { isThere, writeWhole } from '../this-mac/disk.ts';
import { isId } from '../this-mac/fields.ts';
import {
  type Change,
  compared,
  type Entry,
  type Fields,
  isKind,
  type Outcome,
  PARTS,
  pick,
  PROTOCOL,
  same,
  valueOf,
} from '../synced/protocol.ts';

/**
 * A simulated server with invented people and invented tasks, so that two apps
 * on one Mac can be tried together. It is a program of its own, listens on this
 * Mac only, and knows nothing of the real server.
 */
export const PORT = 47_629;

export const PEOPLE = {
  an: { id: '11111111-1111-4111-8111-111111111111', name: 'An (test)' },
  binh: { id: '22222222-2222-4222-8222-222222222222', name: 'Bình (test)' },
} as const;
export type Person = keyof typeof PEOPLE;
export const isPerson = (value: unknown): value is Person =>
  typeof value === 'string' && Object.hasOwn(PEOPLE, value);
export const TEAM = '33333333-3333-4333-8333-333333333333';
export const OWN = '44444444-4444-4444-8444-444444444444';

type Space = {
  name: string;
  members: string[];
  revision: number;
  entries: Record<string, Entry>;
};
type Receipt = { content: string; is: 'saved' | 'conflict' | 'gone' | 'bad' };
type State = {
  sessions: Record<string, string>;
  spaces: Record<string, Space>;
  receipts: Record<string, Receipt>;
};

/** A no with a number, as over HTTP. */
export class Refusal extends Error {
  readonly status: number;
  constructor(status: number) {
    super(String(status));
    this.status = status;
  }
}

function invented(): State {
  const listEntry = (id: string, name: string, status: string): Entry => ({
    ...{ kind: 'list', id, version: 1 },
    value: valueOf('list', { name, status, colour: 'BLUE', trash: null }),
  });
  const space = (name: string, members: string[], first: string): Space => {
    const list = randomUUID();
    const task = randomUUID();
    const entries = [
      listEntry(list, 'To do', 'not_started'),
      listEntry(randomUUID(), 'Done', 'done'),
      {
        ...{ kind: 'task' as const, id: task, version: 1 },
        value: valueOf('task', {
          ...{ name: first, description: '', list, priority: null },
          ...{ start: null, end: null, completed: null, trash: null },
        }),
      },
    ];
    return {
      ...{ name, members, revision: 1 },
      entries: Object.fromEntries(entries.map((entry) => [entry.id, entry])),
    };
  };
  const { an, binh } = PEOPLE;
  return {
    sessions: {},
    receipts: {},
    spaces: {
      [TEAM]: space('Test team', [an.id, binh.id], 'Water the plants'),
      [OWN]: space('An’s test workspace', [an.id], 'Call the bike shop'),
    },
  };
}

export class TestServer {
  /** What it speaks. A test makes it older or newer. */
  protocol = { from: PROTOCOL, to: PROTOCOL };
  /** Entries in one part. */
  partSize = 100;
  state: State;
  readonly #file: string | null;
  readonly #now: () => number;

  constructor(file: string | null = null, now = Date.now) {
    this.#file = file;
    this.#now = now;
    this.state =
      file && isThere(file)
        ? (JSON.parse(readFileSync(file, 'utf8')) as State)
        : invented();
  }

  /**
   * One step, like in a real database: on the disk as a whole, or not done.
   * So nothing is ever confirmed that a restart would forget.
   */
  #step<T>(run: () => T): T {
    const before = JSON.stringify(this.state);
    try {
      const result = run();
      const after = JSON.stringify(this.state);
      if (this.#file && after !== before) writeWhole(this.#file, after);
      return result;
    } catch (error) {
      this.state = JSON.parse(before) as State;
      throw error;
    }
  }

  signIn(person: Person): { token: string; account: string } {
    const token = randomUUID();
    const account = PEOPLE[person].id;
    this.#step(() => {
      this.state.sessions[token] = account;
    });
    return { token, account };
  }
  signOut(token: string): void {
    this.#step(() => {
      delete this.state.sessions[token];
    });
  }

  setMember(space: string, person: Person, is: boolean): void {
    const { id } = PEOPLE[person];
    this.#step(() => {
      const one = this.state.spaces[space];
      if (!one) return;
      one.members = one.members.filter((member) => member !== id);
      if (is) one.members.push(id);
    });
  }

  #who(token: string): string {
    const account = this.state.sessions[token];
    if (!account) throw new Refusal(401);
    return account;
  }
  #space(account: string, id: string): Space {
    const space = Object.hasOwn(this.state.spaces, id)
      ? this.state.spaces[id]
      : undefined;
    // Not there and not allowed look the same.
    if (!space?.members.includes(account)) throw new Refusal(403);
    return space;
  }

  hello(token: string) {
    const account = this.#who(token);
    return {
      protocol: this.protocol,
      account,
      time: this.#now(),
      workspaces: Object.entries(this.state.spaces)
        .filter(([, { members }]) => members.includes(account))
        .map(([id, { name, revision }]) => ({ id, name, revision })),
    };
  }

  read(token: string, workspace: string, from: number) {
    const account = this.#who(token);
    const { entries, revision } = this.#space(account, workspace);
    const all = Object.values(entries);
    const to = from + this.partSize;
    return {
      ...{ account, workspace, revision },
      total: all.length,
      entries: all.slice(from, to),
      next: to < all.length ? to : null,
    };
  }

  /**
   * About this account's own changes only, and nothing else. So it may still
   * ask after its access to the workspace has ended.
   */
  receipts(token: string, ids: string[]): string[] {
    const account = this.#who(token);
    return ids.filter(
      (id) => this.state.receipts[`${account} ${id}`]?.is === 'saved'
    );
  }

  send(token: string, workspace: string, change: Change): Outcome {
    return this.#step(() => this.#send(token, workspace, change));
  }
  #send(token: string, workspace: string, change: Change): Outcome {
    const account = this.#who(token);
    const space = this.#space(account, workspace);
    if (change.protocol < this.protocol.from) throw new Refusal(426);
    if (change.protocol > this.protocol.to) throw new Refusal(426);
    const key = `${account} ${change.id}`;
    const content = createHash('sha256')
      .update(JSON.stringify([workspace, change]))
      .digest('hex');
    const known = this.state.receipts[key];
    if (known && known.content !== content)
      return { is: 'refused', why: 'not-allowed' };
    const is = known?.is ?? this.#write(space, change);
    if (!known) this.state.receipts[key] = { content, is };
    const entry = space.entries[change.entry];
    if (is === 'bad') return { is: 'refused', why: 'not-allowed' };
    if (is === 'gone' || !entry) return { is: 'refused', why: 'gone' };
    return { is, entry };
  }

  #write(space: Space, change: Change): Receipt['is'] {
    const { kind, entry: id, part, before, after } = change;
    if (!isId(change.id) || !isId(id) || !isKind(kind)) return 'bad';
    const old = space.entries[id];
    try {
      if (part === 'new') {
        // An ID that is taken says nothing about what it belongs to.
        const isTaken = Object.values(this.state.spaces).some(
          ({ entries }) => id in entries
        );
        if (isTaken) return 'bad';
        return this.#put(space, {
          kind,
          id,
          version: 0,
          value: valueOf(kind, after),
        });
      }
      const names = Object.hasOwn(PARTS[kind], part) ? PARTS[kind][part] : null;
      if (!names || !before) return 'bad';
      if (!old || old.kind !== kind) return 'gone';
      const now = old.value as Fields;
      if (!same(names, now, after)) {
        if (!same(compared(change), now, before)) return 'conflict';
        // Nobody would see an edit of something that was deleted meanwhile.
        if (part !== 'trash' && now.trash !== null) return 'conflict';
        // Somebody added a task that the person who deletes has not seen.
        const isInUse = Object.values(space.entries).some(
          ({ kind: what, value }) =>
            what === 'task' &&
            (value as Fields).list === id &&
            value.trash === null
        );
        if (part === 'trash' && after.trash !== null && isInUse)
          return 'conflict';
      }
      return this.#put(space, {
        ...old,
        value: valueOf(kind, { ...now, ...pick(after, names) }),
      });
    } catch {
      return 'bad';
    }
  }

  #put(space: Space, entry: Entry): Receipt['is'] {
    const { list, trash } = entry.value as Fields;
    if (entry.kind === 'task') {
      const place = space.entries[String(list)];
      if (place?.kind !== 'list') return 'gone';
      if (trash === null && place.value.trash !== null) return 'gone';
    }
    space.revision++;
    space.entries[entry.id] = { ...entry, version: entry.version + 1 };
    return 'saved';
  }

  /** One question. A page of a website never gets an answer. */
  answer(
    name: unknown,
    token: string,
    given: Fields,
    /** Whom the app means. The sign-in may belong to somebody else by now. */
    expected: string
  ): unknown {
    const workspace = String(given.workspace);
    if (name !== 'sign-in' && name !== 'sign-out')
      if (this.#who(token) !== expected) throw new Refusal(401);
    switch (name) {
      case 'sign-in':
        if (!isPerson(given.person)) throw new Refusal(400);
        return this.signIn(given.person);
      case 'sign-out':
        return this.signOut(token) ?? null;
      case 'hello':
        return this.hello(token);
      case 'read':
        return this.read(token, workspace, Number(given.from) || 0);
      case 'send':
        return this.send(token, workspace, given.change as Change);
      case 'receipts':
        return this.receipts(token, given.ids as string[]);
      default:
        throw new Refusal(404);
    }
  }
}

const LONGEST = 2_000_000;
async function bodyOf(request: IncomingMessage): Promise<Fields> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request) {
    size += (part as Buffer).length;
    if (size > LONGEST) throw new Refusal(413);
    parts.push(part as Buffer);
  }
  const body: unknown = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (typeof body !== 'object' || body === null) throw new Refusal(400);
  return body as Fields;
}

export function listen(server: TestServer, port = PORT): Promise<Server> {
  const http = createServer((request, response) => {
    void (async () => {
      const { headers, method, url } = request;
      const isOurs =
        method === 'POST' &&
        headers.origin === undefined &&
        headers['x-tuturuuu-test'] === '1' &&
        /^127\.0\.0\.1:\d+$/.test(headers.host ?? '');
      if (!isOurs) throw new Refusal(400);
      const token = (headers.authorization ?? '').replace(/^Bearer /, '');
      const expected = String(headers['x-tuturuuu-expected-account']);
      const given = await bodyOf(request);
      return server.answer(url?.slice(1), token, given, expected);
    })().then(
      (value) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(value));
      },
      (error: unknown) => {
        const status = error instanceof Refusal ? error.status : 500;
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify(status === 403 ? { code: 'NO_WORKSPACE_ACCESS' } : {})
        );
      }
    );
  });
  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, '127.0.0.1', () => resolve(http));
  });
}

/** `node test-server.js <file>`: the file keeps the invented tasks. */
if (import.meta.main) {
  const file = process.argv[2];
  if (!file) throw new Error('Say where the invented tasks are kept');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  await listen(new TestServer(file));
  console.log(`Simulated server on 127.0.0.1:${PORT}, invented tasks only`);
}
