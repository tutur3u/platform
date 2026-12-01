import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLI_EXIT } from '../cli-contracts';
import { createCredentialStore } from '../credential-store';
import { runUpskiiCommand } from './index';

afterEach(() => {
  process.exitCode = undefined;
});

describe('Upskii QA usage errors', () => {
  const marker = 'dummy-rejected-QA-input';
  const invalidFlags = [
    [
      '--yes',
      ['users', 'list', `--yes=${marker}`],
      'INVALID_FLAG_VALUE',
      'true or false',
    ],
    [
      '--run',
      ['users', 'create', '--run', marker, '--role', 'teacher'],
      'INVALID_RUN_LABEL',
      '4–31',
    ],
    [
      '--run',
      ['users', 'list', `--run=${marker}`],
      'INVALID_RUN_LABEL',
      '4–31',
    ],
    ['--run', ['sweep', `--run=${marker}`], 'INVALID_RUN_LABEL', '4–31'],
    [
      '--role',
      ['users', 'create', '--run', 'demo-run', `--role=${marker}`],
      'INVALID_QA_ROLE',
      'teacher, student, or outsider',
    ],
    [
      '--mode',
      ['users', 'purge', 'qa-user', '--mode', marker],
      'INVALID_PURGE_MODE',
      'dry-run, apply, or verify',
    ],
    [
      '--state',
      ['users', 'list', `--state=${marker}`],
      'INVALID_STATE_FILTER',
      'active or expired',
    ],
    [
      '--format',
      [
        'session',
        'qa-user',
        '--credentials',
        'unused.json',
        '--out',
        'unused.json',
        `--format=${marker}`,
      ],
      'INVALID_SESSION_FORMAT',
      'storage-state or cookie',
    ],
    [
      '--ttl',
      [
        'users',
        'create',
        '--run',
        'demo-run',
        '--role',
        'teacher',
        `--ttl=${marker}`,
      ],
      'INVALID_TTL',
      '60s and 7200s',
    ],
  ] as const;
  const invalidInputs = [
    ...invalidFlags.map(
      ([flag, args, code, acceptedForms]) =>
        [flag, ['qa', ...args], code, acceptedForms] as const
    ),
    ['subfamily', [marker], 'UNKNOWN_UPSKII_SUBFAMILY', '--help'],
    ['qa subcommand', ['qa', marker], 'UNKNOWN_SUBCOMMAND', '--help'],
    [
      'users subcommand',
      ['qa', 'users', marker],
      'UNKNOWN_SUBCOMMAND',
      'create, list, get, disable, or purge',
    ],
    [
      'bundle subcommand',
      ['qa', 'bundle', marker],
      'UNKNOWN_SUBCOMMAND',
      'create or teardown',
    ],
    ...['get', 'disable', 'purge'].map(
      (action) =>
        [
          'userId',
          ['qa', 'users', action, `../${marker}`],
          'INVALID_USER_ID',
          '1–128',
        ] as const
    ),
  ] as const;

  describe.each(['text', 'json'] as const)('%s diagnostics', (format) => {
    it.each(invalidInputs)(
      'redacts rejected %s input (case %#)',
      async (flag, args, code, acceptedForms) => {
        const write = vi.fn();
        const writeErr = vi.fn<(chunk: string) => void>();
        const fetch = vi.fn<typeof globalThis.fetch>();
        const credentialStore = createCredentialStore({ env: {} });
        const getCredential = vi
          .spyOn(credentialStore, 'get')
          .mockResolvedValue({
            backend: 'file',
            env: 'staging',
            family: 'upskii-qa',
            profile: 'default',
            scopes: ['upskii:qa'],
            secret: 'dummy-qa-provisioner-fixture',
            updatedAt: '2026-01-01T00:00:00.000Z',
          });
        await runUpskiiCommand(
          [
            ...args,
            '--env',
            'staging',
            ...(format === 'json' ? ['--json'] : ['--no-color']),
          ],
          { credentialStore, envVars: {}, fetch, write, writeErr }
        );
        const stderr = writeErr.mock.calls.map(([chunk]) => chunk).join('');
        expect(write).not.toHaveBeenCalled();
        expect(stderr.includes(marker)).toBe(false);
        expect(stderr).toContain(code);
        expect(stderr).toContain(flag);
        expect(stderr).toContain(acceptedForms);
        if (format === 'json')
          expect(JSON.parse(stderr)).toMatchObject({
            ok: false,
            error: { code },
          });
        expect(process.exitCode).toBe(CLI_EXIT.usage);
        expect(getCredential).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
      }
    );
  });
});
