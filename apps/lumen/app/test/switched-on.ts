import { afterAll, beforeAll } from 'bun:test';
import { type Switch, SWITCHES } from '../src/switches';

/** For the tests of parts that this version leaves out: they stay checked, and only while this file runs. */
export function switchedOn(...names: Switch[]) {
  const switches = SWITCHES as Record<Switch, boolean>;
  const before = names.map((name) => switches[name]);
  beforeAll(() => { for (const name of names) switches[name] = true; });
  afterAll(() => names.forEach((name, index) => { switches[name] = before[index]!; }));
}
