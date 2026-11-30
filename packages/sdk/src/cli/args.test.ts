import { describe, expect, it } from 'vitest';
import { InvalidFlagError, parseArgs } from './args';

const workspaceId = '00000000-0000-0000-0000-000000000000';

describe('parseArgs', () => {
  it.each([
    [`--workspace ${workspaceId}`, 'Whitespace in flag key', '--workspace'],
    ['--workspce', 'Unknown flag', '--workspce'],
    [`--workspce=${workspaceId}`, 'Unknown flag', '--workspce'],
    [`--workspce ${workspaceId}`, 'Whitespace in flag key', '--workspce'],
  ])(
    'rejects %s with a usage exit code and redacted diagnostic',
    (flag, reason, name) => {
      expect(() => parseArgs(['wiki', flag])).toThrow(InvalidFlagError);
      expect(() => parseArgs(['wiki', flag])).toThrow(
        expect.objectContaining({
          exitCode: 2,
          message: `${reason} "${name}". Did you mean --workspace?`,
        })
      );
    }
  );

  it.each([[['--workspace', workspaceId]], [[`--workspace=${workspaceId}`]]])(
    'parses %j as a workspace selection',
    (args) => {
      expect(parseArgs(['wiki', ...args, '--json'])).toEqual({
        flags: { workspace: workspaceId, json: true },
        positionals: ['wiki'],
      });
    }
  );

  it('preserves flags forwarded to a subprocess', () => {
    expect(parseArgs(['box', 'run', '--', 'bun', '--unknown-to-ttr'])).toEqual({
      flags: {},
      positionals: ['box', 'run', 'bun', '--unknown-to-ttr'],
    });
  });

  it('redacts unrecognized option-like values after bare options', () => {
    expect(() =>
      parseArgs(['--profile', '--fixture-data=inline-value'])
    ).toThrow(/^Unknown flag after "--profile"\. Did you mean --[a-z-]+\?$/u);
  });

  it('allows explicitly assigned values that start with two dashes', () => {
    expect(parseArgs(['--value=--outline'])).toEqual({
      flags: { value: '--outline' },
      positionals: [],
    });
  });
});
