import {
  readHello,
  readIds,
  readOutcome,
  readPart,
} from '../synced/answers.ts';
import {
  NoAccess,
  NoAnswer,
  OtherProtocol,
  type Remote,
  SignInAgain,
} from '../synced/protocol.ts';
import { type Person, PORT } from './test-server.ts';

const LIMIT_MS = 10_000;

async function ask(
  port: number,
  name: string,
  token: string,
  body: object,
  /** Who this is about. The server says no if it is somebody else by now. */
  account = ''
): Promise<unknown> {
  let answer: Response;
  let code: unknown;
  try {
    answer = await fetch(`http://127.0.0.1:${port}/${name}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-tuturuuu-test': '1',
        'x-tuturuuu-expected-account': account,
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(LIMIT_MS),
    });
    const value: unknown = await answer.json();
    if (answer.ok) return value;
    ({ code } = value as { code?: unknown });
  } catch {
    throw new NoAnswer('The simulated server does not answer');
  }
  if (answer.status === 401) throw new SignInAgain();
  // Only in the server's own words. Any other no deletes nothing.
  if (answer.status === 403 && code === 'NO_WORKSPACE_ACCESS')
    throw new NoAccess();
  if (answer.status === 426) throw new OtherProtocol();
  throw new NoAnswer(`The simulated server said ${answer.status}`);
}

/** Speaks with the simulated server on this Mac, and with nothing else. */
export function testRemote(
  { token, account }: { token: string; account: string },
  isOffline: () => boolean,
  port = PORT
): Remote {
  const call = async (name: string, body: object) => {
    if (isOffline()) throw new NoAnswer('Offline by choice');
    const value = await ask(port, name, token, body, account);
    // Turned off while it was on its way, so the answer never arrived.
    if (isOffline()) throw new NoAnswer('Offline by choice');
    return value;
  };
  return {
    hello: async () => readHello(await call('hello', {})),
    read: async (workspace, from) =>
      readPart(await call('read', { workspace, from })),
    send: async (workspace, change) =>
      readOutcome(await call('send', { workspace, change })),
    receipts: async (workspace, ids) =>
      readIds(await call('receipts', { workspace, ids })),
  };
}

export async function testSignIn(
  person: Person,
  port = PORT
): Promise<{ token: string; account: string }> {
  const { token, account } = (await ask(port, 'sign-in', '', { person })) as {
    token: string;
    account: string;
  };
  return { token, account };
}
export const testSignOut = async (token: string, port = PORT): Promise<void> =>
  void (await ask(port, 'sign-out', token, {}));
