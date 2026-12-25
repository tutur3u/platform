import test from 'node:test';
import { asksNothingOfLumen } from './takeover-refused.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test('a start with a switch asks for nothing from Lumen', onAMac, async (t) => {
  process.argv.push('--remote-debugging-port=0');
  await asksNothingOfLumen(t);
});
