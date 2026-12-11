import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bun, realNode } from './resources-test-fixtures';

it('uses the OS account with a spoofed HOME and PATH on Node and Bun', async () => {
  const home = await mkdtemp(join(tmpdir(), 'ttr-policy-account-'));
  try {
    const execOptions = {
      cwd: home,
      encoding: 'utf8',
      timeout: 5_000,
    } as const;
    const accountHome = execFileSync(
      realNode,
      ['-p', "require('node:os').userInfo().homedir"],
      { ...execOptions, env: {} }
    ).trimEnd();
    expect(accountHome).not.toBe(home);
    const moduleUrl = new URL('./resources-policy-account.ts', import.meta.url);
    const script = `
      const { resourcePolicyAccount } = await import(${JSON.stringify(moduleUrl.href)});
      const { uid, homedir } = await resourcePolicyAccount();
      console.log(JSON.stringify({
        runtime: process.versions.bun ? 'bun' : 'node',
        home: process.env.HOME,
        account: { uid, homedir },
      }));
    `;
    const runtimes = [
      {
        runtime: 'node',
        executable: realNode,
        options: ['--input-type=module'],
      },
      { runtime: 'bun', executable: bun, options: ['--no-env-file'] },
    ];
    for (const { runtime, executable, options } of runtimes) {
      const output = execFileSync(executable, [...options, '-e', script], {
        ...execOptions,
        env: { HOME: home, USER: 'fixture', LOGNAME: 'fixture', PATH: home },
      });
      expect(JSON.parse(output), runtime).toEqual({
        runtime,
        home,
        account: { uid: process.getuid?.(), homedir: accountHome },
      });
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
