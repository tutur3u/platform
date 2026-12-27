import type test from 'node:test';
import {
  type EngineOptions,
  type Session,
  startEngine,
} from '../src/main/lumen/engine.ts';

/** A test that fails must end its engine too, or the run would not finish. */
export async function anEngine(
  t: test.TestContext,
  options: Omit<EngineOptions, 'keychain' | 'offline'>
) {
  const engine = await startEngine({
    ...options,
    keychain: false,
    offline: true,
  });
  t.after(() => engine.stop());
  return engine;
}

export async function ask(
  { origin, secret }: Session,
  path: string,
  body?: object
): Promise<{ status: number; value: any }> {
  const response = await fetch(`${origin}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-lumen-token': secret, 'content-type': 'application/json' },
    ...(body && { body: JSON.stringify(body) }),
  });
  return { status: response.status, value: await response.json() };
}
