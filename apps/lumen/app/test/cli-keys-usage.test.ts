// Usage errors from `lumen keys` never repeat text that is not a configured key
// name: a key pasted where the name goes must not reach the terminal.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { join } from 'node:path';
import { canaryKey, temporaryHome } from './helpers';

let temporary: ReturnType<typeof temporaryHome>;
beforeEach(() => {
  temporary = temporaryHome();
});
afterEach(() => temporary.cleanup());

/** The real CLI with the keychain off, so the run never reaches the system keychain. */
function cli(args: string[]) {
  const run = Bun.spawnSync([process.execPath, 'src/cli.ts', ...args], {
    cwd: join(import.meta.dir, '..'),
    env: {
      HOME: join(temporary.home, 'home'),
      LUMEN_HOME: join(temporary.home, 'data'),
      PATH: process.env.PATH ?? '',
      LUMEN_KEYCHAIN: 'off',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return { code: run.exitCode, output: run.stdout.toString() + run.stderr.toString() };
}

test('clear-pending without the confirmation never repeats a key pasted as the name', () => {
  // A shape the output redactor does not know.
  const pasted = canaryKey(['p', 'k-']);
  const result = cli(['keys', 'clear-pending', pasted]);
  expect(result.code).toBe(1);
  expect(result.output).not.toContain(pasted);
  expect(result.output).toContain('bun run lumen keys clear-pending <name> --removal <id> --yes-no-keychain-copy');
});

test('clear-pending without the confirmation names a configured key in the command to run', () => {
  const result = cli(['keys', 'clear-pending', 'openai']);
  expect(result.code).toBe(1);
  expect(result.output).toContain('bun run lumen keys clear-pending openai --removal <id> --yes-no-keychain-copy');
});

test('delete with a key pasted as the name refuses without repeating it', () => {
  const pasted = canaryKey(['p', 'k-']);
  const result = cli(['keys', 'delete', pasted]);
  expect(result.code).toBe(1);
  expect(result.output).not.toContain(pasted);
});

test('clear-pending never repeats a key pasted where the removal id goes', () => {
  const pasted = canaryKey(['p', 'k-']);
  const result = cli(['keys', 'clear-pending', 'openai', '--removal', pasted, '--yes-no-keychain-copy']);
  expect(result.code).toBe(1);
  expect(result.output).not.toContain(pasted);
  expect(result.output).toContain('bun run lumen keys clear-pending openai --removal <id> --yes-no-keychain-copy');
});

test('a rejected clear-pending never repeats a pasted value shaped like a removal id', () => {
  // Sixteen lowercase hex characters: the shape of a removal id, which the output redactor does not know.
  const pasted = crypto.randomUUID().replaceAll('-', '').slice(0, 16);
  for (const confirmation of [[], ['--yes'], ['--yes-no-keychain-copy', 'extra']]) {
    const result = cli(['keys', 'clear-pending', 'openai', '--removal', pasted, ...confirmation]);
    expect(result.code).toBe(1);
    expect(result.output).not.toContain(pasted);
    expect(result.output).toContain('bun run lumen keys clear-pending openai --removal <id> --yes-no-keychain-copy');
  }
});
