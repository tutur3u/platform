import type test from 'node:test';
import { PinFile } from '../src/main/apps/pin-file.ts';
import { appsTable } from '../src/main/apps/table.ts';
import { withBoth } from './covers-help.ts';
import { tick } from './window-help.ts';

export const somePins = () => new PinFile('/no/such/folder/bar.json');

/** The window with the calls of the Apps page, as main.ts connects them. */
export async function withApps(t: test.TestContext, person: string | null) {
  const pins = somePins();
  const opened = await withBoth(t, person, undefined, pins);
  const table = appsTable(() => opened.app.apps, pins);
  const ask = async (name: string, value: unknown = {}) => {
    const page = { project: null, isCurrent: () => true };
    const answer = table.run(`apps.${name}`, value, () => true, page);
    await tick();
    return answer;
  };
  return { ...opened, ask, pins, table };
}
