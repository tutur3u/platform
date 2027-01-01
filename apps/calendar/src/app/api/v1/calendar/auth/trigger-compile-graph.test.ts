import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('keeps the sync helpers out of the Google callback', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/app/api/v1/calendar/auth/callback/route.ts'),
    'utf8'
  );
  expect(source).not.toContain('@tuturuuu/trigger');
});
