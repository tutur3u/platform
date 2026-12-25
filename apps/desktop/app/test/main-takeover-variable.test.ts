import test from 'node:test';
import { asksNothingOfLumen } from './takeover-refused.ts';

const onAMac = { skip: process.platform !== 'darwin' };

test('nor does a start with a variable that gives orders', onAMac, (t) =>
  asksNothingOfLumen(t, { NODE_COMPILE_CACHE: '/made-up' })
);
