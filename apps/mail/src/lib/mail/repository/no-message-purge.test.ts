import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const SOURCE = path.resolve(import.meta.dirname, '../../..');
const MESSAGE_DELETE =
  /(?:mailMessageTable\([^)]*\)|\(\s*[\w.]+,\s*'mail_(?:messages|threads)'\s*\)|from\(\s*'mail_(?:messages|threads)'\s*\))\s*\.delete\([^)]*\)[^;]*;/gu;

/**
 * Trash and Spam only hide mail. No code path may delete a stored message
 * except a person discarding their own draft.
 */
it('deletes no stored message except a draft', () => {
  const deletes = globSync('**/*.{ts,tsx}', { cwd: SOURCE })
    .filter((file) => !/\.(?:test|fixture)\./u.test(file))
    .flatMap((file) =>
      [
        ...readFileSync(path.join(SOURCE, file), 'utf8').matchAll(
          MESSAGE_DELETE
        ),
      ].map(([statement]) => ({ file, statement }))
    );
  expect(deletes.map(({ file }) => file)).toEqual([
    'lib/mail/repository/drafts.ts',
  ]);
  expect(deletes[0]?.statement).toContain(".eq('status', 'draft')");
});
