import { chatBody, type Turn } from '../../shared/val/conversation.ts';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readAgreed } from './agreement.ts';

export const mark = (person: string) =>
  createHash('sha256').update(person).digest('hex');

/** A read must never remove a decision belonging to a different person. */
export function stored(path: string, person: string) {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (
      !value ||
      typeof value !== 'object' ||
      !('owner' in value) ||
      value.owner !== mark(person) ||
      !('answer' in value)
    )
      return null;
    return readAgreed(value.answer);
  } catch {
    return null;
  }
}

type Action =
  | { kind: 'models' }
  | { kind: 'text'; model: string; text: string; history?: readonly Turn[] };
type Request = { kind: string; path: string; method: string; body?: string };

/** Main only. Bind a single request to the Send or Connect click. */
export function review(action: Action, current: () => boolean) {
  const models = action.kind === 'models';
  const body = action.kind === 'text' ? chatBody(action) : undefined;
  let spent = false;
  const expires = performance.now() + 60_000;
  return (request: Request) => {
    if (spent) return false;
    spent = true;
    return (
      current() &&
      performance.now() < expires &&
      request.kind === (models ? 'models' : 'text') &&
      request.method === (models ? 'GET' : 'POST') &&
      request.path === (models ? '/api/models' : '/api/chat/completions') &&
      request.body === body
    );
  };
}
