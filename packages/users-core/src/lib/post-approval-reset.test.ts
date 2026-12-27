import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  withCheckApprovalReset,
  withPostApprovalReset,
} from './post-approval-reset';
import { upsertPostChecks } from './post-check-write';

const extras = vi.hoisted(() => ({ enabled: false }));
vi.mock('./education-extras', async (original) => {
  const defaults = await original<typeof import('./education-extras')>();
  return {
    get CONTACTS_EDUCATION_EXTRAS() {
      return extras.enabled || defaults.CONTACTS_EDUCATION_EXTRAS;
    },
  };
});
beforeEach(() => {
  extras.enabled = true;
});

type Row = Record<string, unknown>;

const WS = 'ws';
const POST = 'post';
const DECIDED = {
  approved_at: '2026-12-01T00:00:00Z',
  approved_by: 'approver',
  rejected_at: null,
  rejected_by: null,
  rejection_reason: null,
};
const OPEN = {
  approved_at: null,
  approved_by: null,
  rejected_at: null,
  rejected_by: null,
  rejection_reason: null,
};

/** Tables in memory, with only the query calls the reset makes. */
function database(approval?: 'true' | 'false') {
  const tables: Record<string, Row[]> = {
    workspace_configs: approval
      ? [{ ws_id: WS, id: 'ENABLE_POST_APPROVAL', value: approval }]
      : [],
    user_group_posts: [
      {
        id: POST,
        title: 'Lesson 1',
        content: 'Colours',
        notes: null,
        homework_content: [{ id: 'a', title: 'Page 3', max_score: 10 }],
        post_approval_status: 'APPROVED',
        ...DECIDED,
      },
    ],
    user_group_post_checks: ['an', 'binh', 'chi'].map((user_id) => ({
      post_id: POST,
      user_id,
      is_completed: true,
      notes: 'Good',
      homework_results: { a: { completed: true, score: 8 } },
      approval_status: user_id === 'chi' ? 'PENDING' : 'APPROVED',
      ...(user_id === 'chi' ? OPEN : DECIDED),
    })),
    post_email_queue: ['an', 'binh'].map((user_id) => ({
      post_id: POST,
      user_id,
      status: user_id === 'an' ? 'queued' : 'sent',
    })),
  };
  const from = (name: string) => {
    const rows = tables[name] ?? [];
    const tests: Array<(row: Row) => boolean> = [];
    let patch: Row | undefined;
    const run = () => {
      const found = rows.filter((row) => tests.every((test) => test(row)));
      if (patch) for (const row of found) Object.assign(row, patch);
      return { data: found.map((row) => ({ ...row })), error: null };
    };
    const query = {
      eq: (column: string, value: unknown) => {
        tests.push((row) => row[column] === value);
        return query;
      },
      in: (column: string, values: unknown[]) => {
        tests.push((row) => values.includes(row[column]));
        return query;
      },
      maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
      select: () => query,
      then: (done: (value: ReturnType<typeof run>) => unknown) => done(run()),
      update: (value: Row) => {
        patch = value;
        return query;
      },
      upsert: async (values: Row[]) => {
        for (const value of values) {
          const saved = rows.find((row) => row.user_id === value.user_id);
          if (saved) Object.assign(saved, value);
          else rows.push({ approval_status: 'PENDING', ...value });
        }
        return { error: null };
      },
    };
    return query;
  };
  return {
    client: {
      from,
      schema: () => ({ from }),
    } as unknown as TypedSupabaseClient,
    post: () => tables.user_group_posts?.[0],
    check: (user: string) =>
      tables.user_group_post_checks?.find((row) => row.user_id === user),
    emails: () => tables.post_email_queue?.map((row) => row.status),
  };
}

const teacher = { canApprove: false, postId: POST, wsId: WS };
const approver = { ...teacher, canApprove: true };

it('preserves approval and queued mail when a teacher edits with extras disabled', async () => {
  extras.enabled = false;
  const db = database('true');
  const patch = await withPostApprovalReset(db.client, teacher, {
    content: 'Numbers',
  });
  await db.client
    .schema('private')
    .from('user_group_posts')
    .update(patch)
    .eq('id', POST);
  expect(db.post()).toMatchObject({
    content: 'Numbers',
    post_approval_status: 'APPROVED',
    ...DECIDED,
  });
  expect(db.check('an')).toMatchObject({
    approval_status: 'APPROVED',
    ...DECIDED,
  });
  expect(db.emails()).toEqual(['queued', 'sent']);
  const writes = await withCheckApprovalReset(db.client, teacher, [
    { user_id: 'an', is_completed: false, notes: 'Try again' },
  ]);
  await upsertPostChecks(
    db.client,
    writes.map((row) => ({ ...row, post_id: POST }))
  );
  expect(db.check('an')).toMatchObject({
    is_completed: false,
    notes: 'Try again',
    approval_status: 'APPROVED',
    ...DECIDED,
  });
  expect(db.emails()).toEqual(['queued', 'sent']);
});

describe('post edits', () => {
  it('put the post and every decided result back to pending', async () => {
    const db = database();
    expect(
      await withPostApprovalReset(db.client, teacher, { content: 'Numbers' })
    ).toEqual({ content: 'Numbers', post_approval_status: 'PENDING', ...OPEN });
    expect(db.check('an')).toMatchObject({
      approval_status: 'PENDING',
      ...OPEN,
    });
    expect(db.check('binh')).toMatchObject({ approval_status: 'PENDING' });
    expect(db.emails()).toEqual(['cancelled', 'sent']);
  });

  it('count a homework change but not the same homework in another key order', async () => {
    const db = database('true');
    const same = [{ max_score: 10, title: 'Page 3', id: 'a' }];
    const patch = { homework_content: same, notes: '', title: 'Lesson 1' };
    expect(await withPostApprovalReset(db.client, teacher, patch)).toBe(patch);
    expect(db.check('an')?.approval_status).toBe('APPROVED');
    expect(
      await withPostApprovalReset(db.client, teacher, {
        homework_content: [{ ...same[0], title: 'Page 4' }],
      } as never)
    ).toMatchObject({ post_approval_status: 'PENDING' });
  });

  it.each([
    ['an approver edits', undefined, approver],
    ['approval is off', 'false' as const, teacher],
  ])('keep the approval when %s', async (_name, setting, scope) => {
    const db = database(setting);
    const patch = { content: 'Numbers' };
    expect(await withPostApprovalReset(db.client, scope, patch)).toBe(patch);
    expect(db.check('an')?.approval_status).toBe('APPROVED');
    expect(db.emails()).toEqual(['queued', 'sent']);
  });
});

describe('result edits', () => {
  const save = async (
    db: ReturnType<typeof database>,
    scope: typeof teacher,
    checks: Array<{
      user_id: string;
      is_completed: boolean;
      notes?: string;
      homework_results?: Record<string, { completed: boolean; score: number }>;
    }>
  ) =>
    upsertPostChecks(
      db.client,
      (await withCheckApprovalReset(db.client, scope, checks)).map((check) => ({
        ...check,
        post_id: POST,
      }))
    );

  it('put only the changed results back to pending, in the same write', async () => {
    const db = database();
    await save(db, teacher, [
      {
        user_id: 'an',
        is_completed: true,
        homework_results: { a: { completed: true, score: 9 } },
      },
      {
        user_id: 'binh',
        is_completed: true,
        homework_results: { a: { score: 8, completed: true } },
      },
      { user_id: 'dung', is_completed: false },
    ]);
    expect(db.check('an')).toMatchObject({
      approval_status: 'PENDING',
      homework_results: { a: { completed: true, score: 9 } },
      notes: 'Good',
      ...OPEN,
    });
    expect(db.check('binh')).toMatchObject({
      approval_status: 'APPROVED',
      ...DECIDED,
    });
    expect(db.check('dung')?.approval_status).toBe('PENDING');
    expect(db.emails()).toEqual(['cancelled', 'sent']);
  });

  it('count a comment change and a tick change', async () => {
    const db = database('true');
    await save(db, teacher, [
      { user_id: 'an', is_completed: true, notes: 'Very good' },
      { user_id: 'binh', is_completed: false },
    ]);
    expect(db.check('an')?.approval_status).toBe('PENDING');
    expect(db.check('binh')?.approval_status).toBe('PENDING');
  });

  it.each([
    ['an approver edits', undefined, approver],
    ['approval is off', 'false' as const, teacher],
  ])('keep the approval when %s', async (_name, setting, scope) => {
    const db = database(setting);
    await save(db, scope, [{ user_id: 'an', is_completed: false }]);
    expect(db.check('an')).toMatchObject({
      approval_status: 'APPROVED',
      is_completed: false,
    });
  });
});
