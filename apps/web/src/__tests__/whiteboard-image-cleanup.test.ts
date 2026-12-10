import { readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('lists a losing upload after reload and stops listing it after a later successful import', async () => {
  const sql = (
    await readFile(
      new URL(
        '../../scripts/whiteboards/list-image-cleanup-candidates.sql',
        import.meta.url
      ),
      'utf8'
    )
  )
    .replaceAll(":'ws_id'", '$1')
    .replaceAll(":'board_id'", '$2');
  const db = new PGlite();
  const ws = 'aaaaaaaa-0000-4000-8000-000000000000';
  const otherWorkspace = 'cccccccc-0000-4000-8000-000000000000';
  const board = 'bbbbbbbb-0000-4000-8000-000000000000';
  // Declare both UUIDs so a missing SQL predicate is observable in the rows.
  const listCandidates = async (workspaceId: string) =>
    (
      await db.query(sql, [workspaceId, board], {
        paramTypes: [types.UUID, types.UUID],
      })
    ).rows;
  const prefix = ws + '/whiteboards/' + board + '/';
  const path = (name: string) => prefix + name + '.png';
  const image = (fileId: string) => ({ id: fileId, type: 'image', fileId });
  const snapshot = (names: string[]) =>
    JSON.stringify({ elements: names.map((n) => image(path(n))) });
  try {
    await db.exec(
      'CREATE SCHEMA storage; CREATE TABLE storage.objects (bucket_id text, name text); CREATE TABLE public.workspace_whiteboards (ws_id uuid, id uuid, snapshot jsonb);'
    );
    await db.query(
      'INSERT INTO public.workspace_whiteboards VALUES ($1,$2,$3)',
      [ws, board, snapshot(['shared'])]
    );
    for (const [bucket, name] of [
      ['workspaces', path('shared')],
      ['workspaces', path('loser')],
      ['other', path('foreign')],
      ['workspaces', ws + '/whiteboards/elsewhere/foreign.png'],
    ]) {
      await db.query('INSERT INTO storage.objects VALUES ($1,$2)', [
        bucket,
        name,
      ]);
    }
    expect(await listCandidates(ws)).toEqual([{ name: path('loser') }]);
    expect(await listCandidates(otherWorkspace)).toEqual([]);
    await db.query('UPDATE public.workspace_whiteboards SET snapshot = $1', [
      JSON.stringify(snapshot(['shared', 'loser'])),
    ]);
    expect(await listCandidates(ws)).toEqual([]);
  } finally {
    await db.close();
  }
});
