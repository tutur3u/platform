import * as calls from '../engine/calls.ts';
import { Refused as WrongValue } from '../pages/check.ts';

export { Declined, Failed, LIMIT_MS, shaped } from '../engine/calls.ts';

export type Request = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  body?: unknown;
};

const WAYS: calls.Ways = {
  /** Some codes of the engine that say the same to a person. */
  names: { chat_stale: 'stale', chat_studio_stale: 'stale' },
  declinesTooLarge: true,
};

export const shortCode = (code: unknown): string =>
  calls.shortCode(code, WAYS.names);

/** What went wrong, in a code that a page may see. */
export function codeFor(error: unknown): string {
  if (error instanceof calls.Failed) return error.message;
  if (error instanceof WrongValue) return 'invalid_request';
  if (error instanceof Error && error.name === 'TimeoutError') return 'timeout';
  if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
  return 'offline';
}

/** Sends one request, and gives the answer unread once the engine agreed. */
export const open = (
  engine: calls.EngineNow,
  request: Request,
  project: string | null,
  sends: number,
  signal: AbortSignal
): Promise<Response> =>
  calls.open(engine, request, project, sends, signal, WAYS);

export const send = (
  engine: calls.EngineNow,
  request: Request,
  project: string | null,
  limits: { sends: number; takes: number },
  signal: AbortSignal
): Promise<unknown> =>
  calls.send(engine, request, project, limits, signal, WAYS);
