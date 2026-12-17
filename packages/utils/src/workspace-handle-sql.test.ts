// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RESERVED_WORKSPACE_HANDLES,
  WORKSPACE_HANDLE_REGEX,
} from './workspace-handle';

const migrationsDir = join(
  __dirname,
  '../../../apps/database/supabase/migrations'
);

function latestHandleGuard() {
  const body = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .reverse()
    .map((file) => readFileSync(join(migrationsDir, file), 'utf8'))
    .map((sql) =>
      sql.match(
        /function private\.guard_workspace_handle\(\)[\s\S]*?\$\$([\s\S]*?)\$\$;/u
      )
    )
    .find((match) => match !== null)?.[1];
  if (!body) throw new Error('private.guard_workspace_handle() not found');
  return body;
}

describe('database workspace handle guard', () => {
  const body = latestHandleGuard();

  it('refuses the same reserved handles as the API', () => {
    const list = body.match(/any \(array\[([\s\S]*?)\]::text\[\]\)/u)?.[1];
    const sqlNames = [...(list ?? '').matchAll(/'([^']+)'/gu)].map(
      (match) => match[1]
    );
    expect(sqlNames.sort()).toEqual([...RESERVED_WORKSPACE_HANDLES].sort());
  });

  it('applies the same handle format as the API', () => {
    const pattern = body.match(/new\.handle !~ '([^']+)'/u)?.[1];
    expect(pattern).toBe(WORKSPACE_HANDLE_REGEX.source.replaceAll('(?:', '('));
  });
});
