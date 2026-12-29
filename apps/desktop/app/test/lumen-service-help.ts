import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { aFolder, aProgram } from './lumen-help.ts';
import type { Contract } from '../src/main/lumen/engine.ts';
import {
  createLumenService,
  type LumenServiceHost,
} from '../src/main/lumen/service.ts';
/** What the stand-in says of itself. */
const STAND_IN: Contract = { version: '0.0.1', format: 23 };

export function aService(
  t: test.TestContext,
  more: Partial<LumenServiceHost> = {}
) {
  const folder = join(aFolder(t), 'Lumen');
  const program = more.engine ?? aProgram(t);
  const asked: { message: string; buttons: string[] }[] = [];
  const checks = { count: 0, why: null as string | null, button: 0 };
  const service = createLumenService({
    folder,
    engine: program,
    keychain: false,
    offline: true,
    language: 'en',
    contract: STAND_IN,
    async refused() {
      checks.count += 1;
      return checks.why;
    },
    async ask(question) {
      asked.push(question);
      return checks.button;
    },
    ...more,
  });
  t.after(async () => {
    setLocked(false);
    await service.close();
  });
  const data = join(folder, 'data');
  const pid = (): number =>
    JSON.parse(readFileSync(join(data, 'lumen.pid'), 'utf8')).pid;
  return { service, folder, data, program, asked, checks, pid };
}
