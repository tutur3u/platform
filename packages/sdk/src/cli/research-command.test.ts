import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'vitest';
import { isDelegatedCommand } from './delegated-commands';
import { getGlobalHelp } from './help-global';
import {
  findResearchCheckout,
  researchCliEntry,
  runResearchCommand,
} from './research-command.ts';

const checkout = '/work/platform';
const exists = (path: string) => path === join(checkout, researchCliEntry);

test('ttr research is a delegated command listed in global help', () => {
  assert.equal(isDelegatedCommand('research'), true);
  assert.match(getGlobalHelp(), /research <generate\|ingest>/);
});

test('ttr research finds the checkout from a nested directory', () => {
  assert.equal(
    findResearchCheckout(`${checkout}/apps/web/src`, exists),
    checkout
  );
  assert.equal(findResearchCheckout('/elsewhere', exists), null);
});

test('ttr research runs the checkout CLI with the caller cwd and arguments', async () => {
  const calls: { command: string; args: string[]; cwd: string }[] = [];
  const code = await runResearchCommand(
    ['generate', '--size', '5', '--out', 'data'],
    {
      cwd: `${checkout}/tmp`,
      env: {},
      exists,
      spawn: (command, args, options) => {
        calls.push({ command, args, cwd: options.cwd });
        return { status: 0 };
      },
    }
  );
  assert.equal(code, 0);
  assert.deepEqual(calls, [
    {
      command: 'bun',
      args: [
        join(checkout, researchCliEntry),
        'generate',
        '--size',
        '5',
        '--out',
        'data',
      ],
      cwd: `${checkout}/tmp`,
    },
  ]);
});

test('ttr research refuses outside a checkout without spawning', async () => {
  let spawned = false;
  let message = '';
  const code = await runResearchCommand(['ingest', '.'], {
    cwd: '/elsewhere',
    env: {},
    exists,
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
    stderr: { write: (text) => (message += text) },
  });
  assert.equal(code, 2);
  assert.equal(spawned, false);
  assert.match(message, /platform checkout/);
});

test('ttr research propagates the CLI exit status and honours TTR_RESEARCH_ROOT', async () => {
  const code = await runResearchCommand(['ingest', 'x'], {
    cwd: '/elsewhere',
    env: { TTR_RESEARCH_ROOT: checkout },
    exists,
    spawn: () => ({ status: 3 }),
  });
  assert.equal(code, 3);
});
