/**
 * How the app's own pages and Chat speak with Lumen's engine. Each of them keeps
 * its own table of what may be asked; here is only the way there and back.
 */

/** The running engine. A restart makes a new one, so it is compared as such. */
export type EngineNow = {
  origin: string;
  /** Only this file puts it into a request. It is in no answer and no error. */
  secret: string;
  version?: string;
  readonly contract?: unknown;
};

export type Request = {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
};

/** A short fixed code goes to the page. What happened exactly stays here. */
export class Failed extends Error {
  readonly status: number;
  constructor(code: string, status = 0) {
    super(code);
    this.status = status;
  }
}
/** The engine's own no. Then nothing was changed. */
export class Declined extends Failed {}

export const LIMIT_MS = 30_000;
const ERROR_BYTES = 64 * 1_024;

/** What one user of the engine does in a way of its own. */
export type Ways = {
  /** Codes of the engine that it calls by another name. */
  names?: Readonly<Record<string, string>>;
  /** Whether a request that is too large counts as a no of the engine. */
  declinesTooLarge?: boolean;
  /** From here on the engine may have done something. */
  sent?: () => void;
};

export async function readLimited(
  response: Response,
  most: number
): Promise<string> {
  if (Number(response.headers.get('content-length')) > most)
    throw new Failed('too_large');
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of response.body ?? []) {
    size += part.byteLength;
    if (size > most) throw new Failed('too_large');
    parts.push(part);
  }
  return Buffer.concat(parts, size).toString('utf8');
}

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new Failed('bad_answer');
  }
};

export const shortCode = (code: unknown, names: Ways['names'] = {}): string =>
  typeof code === 'string' && /^[a-z_]{1,64}$/.test(code)
    ? Object.hasOwn(names, code)
      ? (names[code] ?? code)
      : code
    : 'internal_error';

const errorIn = (body: unknown): unknown =>
  typeof body === 'object' && body !== null && 'error' in body
    ? body.error
    : null;

/** Reads an answer the way a table says, and says no to any other. */
export const shaped = <Value>(read: () => Value): Value => {
  try {
    return read();
  } catch {
    throw new Failed('bad_answer');
  }
};

const observers = new WeakMap<EngineNow, (project: string) => void>();
export function observeProjects(
  engine: EngineNow,
  opened: (project: string) => void
) {
  observers.set(engine, opened);
}

/** Sends one request, and gives the answer unread once the engine agreed. */
export async function open(
  engine: EngineNow,
  { method, path, body }: Request,
  project: string | null,
  sends: number,
  signal: AbortSignal,
  { names, declinesTooLarge = false, sent }: Ways = {}
): Promise<Response> {
  const text = body === undefined ? undefined : JSON.stringify(body);
  if (Buffer.byteLength(text ?? path) > sends)
    throw new (declinesTooLarge ? Declined : Failed)('request_too_large');
  signal.throwIfAborted();
  sent?.();
  let response: Response;
  try {
    response = await fetch(engine.origin + path, {
      method,
      redirect: 'error',
      signal,
      headers: {
        'x-lumen-token': engine.secret,
        ...(project !== null && { 'x-lumen-project': project }),
        ...(text !== undefined && { 'content-type': 'application/json' }),
      },
      ...(text !== undefined && { body: text }),
    });
  } finally {
    // The database may already be open when a response is lost.
    if (project !== null) observers.get(engine)?.(project);
  }
  if (response.ok) return response;
  const { status } = response;
  const said = errorIn(parsed(await readLimited(response, ERROR_BYTES)));
  // After an error of its own the engine may have done the work or not.
  throw new (status >= 400 && status < 500 ? Declined : Failed)(
    shortCode(said, names),
    status
  );
}

/** The same, for an answer that is read whole. */
export async function send(
  engine: EngineNow,
  request: Request,
  project: string | null,
  limits: { sends: number; takes: number },
  signal: AbortSignal,
  ways?: Ways
): Promise<unknown> {
  const { sends, takes } = limits;
  const response = await open(engine, request, project, sends, signal, ways);
  return parsed(await readLimited(response, takes));
}
