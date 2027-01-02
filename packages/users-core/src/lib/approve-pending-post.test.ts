import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approvePendingPost,
  approvePendingPosts,
} from './approve-pending-post';

const extras = vi.hoisted(() => ({ enabled: true }));
vi.mock('./education-extras', () => ({
  get CONTACTS_EDUCATION_EXTRAS() {
    return extras.enabled;
  },
}));

type Post = Record<string, unknown> & {
  post_approval_status: string;
  review_revision: number;
};

/** Saved posts that count a revision for each change, as the database does. */
function store(posts: Record<string, Post>) {
  const writes: string[] = [];
  const from = (table: string) => {
    expect(table).toBe('user_group_posts');
    const filters: [string, unknown][] = [];
    let patch: Partial<Post> | undefined;
    const found = () =>
      Object.entries(posts).filter(([id, post]) =>
        filters.every(([key, value]) => ({ ...post, id })[key] === value)
      );
    const query = {
      eq(key: string, value: unknown) {
        filters.push([key, value]);
        return query;
      },
      maybeSingle: async () => ({ data: found()[0]?.[1] ?? null, error: null }),
      select() {
        if (!patch) return query;
        const rows = found();
        for (const [id, post] of rows) {
          Object.assign(post, patch, {
            review_revision: post.review_revision + 1,
          });
          writes.push(id);
        }
        return Promise.resolve({
          data: rows.map(([id]) => ({ id })),
          error: null,
        });
      },
      update(value: Partial<Post>) {
        patch = value;
        return query;
      },
    };
    return query;
  };
  return {
    client: { schema: () => ({ from }) } as unknown as TypedSupabaseClient,
    writes,
  };
}

const pending = { post_approval_status: 'PENDING', review_revision: 3 };

describe('approving a result with its class post', () => {
  beforeEach(() => {
    extras.enabled = true;
  });

  it('leaves the post alone without the expanded education features', async () => {
    extras.enabled = false;
    // The saved post is newer than the one read, which must not matter either.
    const posts = { a: { ...pending, review_revision: 9 } };
    const { client, writes } = store(posts);
    const results = [{ post_id: 'a', user_group_posts: pending }];
    expect(await approvePendingPost(client, 'a', pending, 'approver')).toBe(
      true
    );
    expect(await approvePendingPosts(client, results, 'approver')).toEqual(
      results
    );
    expect(writes).toEqual([]);
    expect(posts.a.post_approval_status).toBe('PENDING');
  });

  it('approves a pending post for the approver', async () => {
    const posts = { a: { ...pending, rejected_by: 'someone' } };
    const { client } = store(posts);
    expect(await approvePendingPost(client, 'a', pending, 'approver')).toBe(
      true
    );
    expect(posts.a).toMatchObject({
      approved_by: 'approver',
      post_approval_status: 'APPROVED',
      rejected_by: null,
    });
  });

  it.each(['APPROVED', 'REJECTED'])('leaves an %s post as it is', async (s) => {
    const post = { ...pending, post_approval_status: s };
    const { client, writes } = store({ a: { ...post } });
    expect(await approvePendingPost(client, 'a', post, 'approver')).toBe(true);
    expect(writes).toEqual([]);
  });

  it('refuses a post edited after it was read', async () => {
    const edited = { a: { ...pending, review_revision: 4 } };
    const { client, writes } = store(edited);
    expect(await approvePendingPost(client, 'a', pending, 'approver')).toBe(
      false
    );
    expect(writes).toEqual([]);
  });

  it('accepts the same content approved by someone else, but not an edit of it', async () => {
    for (const [revision, accepted] of [
      [4, true],
      [5, false],
    ] as const) {
      const { client } = store({
        a: { post_approval_status: 'APPROVED', review_revision: revision },
      });
      expect(await approvePendingPost(client, 'a', pending, 'approver')).toBe(
        accepted
      );
    }
  });

  it('approves each post once and holds back the results of an edited one', async () => {
    const { client, writes } = store({
      a: { ...pending },
      b: { ...pending, review_revision: 9 },
    });
    const results = ['a', 'a', 'b'].map((post_id, i) => ({
      post_id,
      user_group_posts: pending,
      user_id: `student-${i}`,
    }));
    expect(await approvePendingPosts(client, results, 'approver')).toEqual(
      results.slice(0, 2)
    );
    expect(writes).toEqual(['a']);
  });
});
