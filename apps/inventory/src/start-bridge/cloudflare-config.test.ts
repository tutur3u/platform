// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('checks the generated Void profile import with TypeScript extensions enabled', () => {
  const config = JSON.parse(
    execFileSync('tsc', ['--showConfig', '-p', 'tsconfig.cloudflare.json'], {
      cwd: new URL('../../', import.meta.url),
      encoding: 'utf8',
    })
  );

  expect(config.files).toContain('./void.config.ts');
  expect(config.compilerOptions.allowImportingTsExtensions).toBe(true);
});
