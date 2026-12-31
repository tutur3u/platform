import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const NAME = '20261229100025_vision_boards';
const KEPT = `'7f540000-0000-4000-8000-000000000001/.tuturuuu/vision/7f540000-0000-4000-8000-000000000002-${'a'.repeat(32)}.webp'`;

/**
 * Rehearses the rollback on a disposable database: it refuses while anything is
 * kept, it leaves nothing behind, and the migration applies again after it.
 */
export function rehearseWayBack(container) {
  const read = (file) => readFileSync(`apps/database/${file}`, 'utf8');
  const forth = read(`supabase/migrations/${NAME}.sql`);
  const back = read(`rollbacks/${NAME}.rollback.sql`);
  const run = (sql) =>
    execFileSync(
      'docker',
      [
        ...['exec', '-i', container, 'psql', '-X', '-q', '-A', '-t'],
        ...['-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres'],
      ],
      { encoding: 'utf8', input: sql }
    ).trim();
  const there = () =>
    run(`select (
      select count(*) from pg_class c
      where c.relnamespace = 'private'::regnamespace and c.relname ~ '^vision_'
    ) + (
      select count(*) from pg_proc p
      where p.pronamespace = 'private'::regnamespace and p.proname ~ '^vision_'
    );`);
  const expect = (found, wanted, what) => {
    if (found !== wanted)
      throw new Error(`Way back: ${what}: ${found}, not ${wanted}`);
  };

  const before = there();
  if (before === '0') throw new Error('Way back: the migration is not there');
  run(`insert into private.vision_photo_removals (object_key) values (${KEPT});`);
  let refusal = 'none';
  try {
    run(back);
  } catch (error) {
    refusal = String(error.stderr);
  }
  if (!refusal.includes('Vision boards are not empty'))
    throw new Error(`Way back: not refused while a file is kept: ${refusal}`);
  expect(there(), before, 'after the refusal');
  run('delete from private.vision_photo_removals;');
  run(back);
  expect(there(), '0', 'after the rollback');
  run(forth);
  expect(there(), before, 'after the migration again');
  console.log(`Way back rehearsed: ${before} objects gone and there again`);
}
