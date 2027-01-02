import { describe, expect, it } from 'vitest';
import type { MessageContent } from '../message-content';
import { readHomeworkDetails, readPostContent } from '../post-format';
import { postReviewDigest } from '../post-review-digest';
import { postPatch, UpdatePostSchema } from './post-write';

const file = 'a8900000-0000-4000-8000-000000000001';
const item = 'a8900000-0000-4000-8000-000000000002';
const other = 'a8900000-0000-4000-8000-000000000003';
const bold = (text: string): MessageContent => ({
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text, marks: [{ type: 'bold' }] }],
    },
  ],
});
const picture: MessageContent = {
  type: 'doc',
  content: [
    {
      type: 'media',
      attrs: { mediaId: file, kind: 'image', width: 4, height: 3 },
    },
  ],
};
const homework = [
  { id: item, title: 'Page 3', description: 'old', max_score: 10 },
];
const write = (body: unknown) => {
  const parsed = UpdatePostSchema.safeParse(body);
  return parsed.success ? postPatch(parsed.data) : 'refused';
};

describe('saving a formatted post', () => {
  it('takes the plain text and the files from the formatted text', () => {
    expect(
      write({ content: 'something else', formatted_content: bold('Read') })
    ).toEqual({
      patch: { content: 'Read', formatted_content: bold('Read') },
      mediaIds: [],
    });
    expect(
      write({
        homework_content: homework,
        homework_details: {
          note: { text: 'ignored', content: bold('Be neat') },
          items: { [item]: picture },
        },
      })
    ).toEqual({
      patch: {
        homework_content: [{ ...homework[0], description: '[Hình ảnh]' }],
        homework_details_content: {
          note: { text: 'Be neat', content: bold('Be neat') },
          items: { [item]: picture },
        },
      },
      mediaIds: [file],
    });
  });

  it('leaves other edits and plain homework as they are', () => {
    expect(write({ notes: 'Hi' })).toEqual({
      patch: { notes: 'Hi' },
      mediaIds: [],
    });
    expect(
      write({
        homework_content: homework,
        homework_details: { note: null, items: {} },
      })
    ).toMatchObject({
      patch: { homework_content: homework, homework_details_content: null },
    });
  });

  it('refuses markup, length and items it does not know', () => {
    const script = { type: 'doc', content: [{ type: 'script' }] };
    expect(write({ formatted_content: script })).toBe('refused');
    expect(write({ formatted_content: bold('x'.repeat(10_001)) })).toBeNull();
    const details = (note: unknown, items: unknown) =>
      write({
        homework_content: homework,
        homework_details: { note, items },
      });
    expect(details(null, { [other]: bold('x') })).toBeNull();
    expect(details(null, { [item]: bold('x'.repeat(1001)) })).toBeNull();
    expect(
      details({ text: '', content: bold('x'.repeat(2001)) }, {})
    ).toBeNull();
    expect(write({ homework_details: { note: null, items: {} } })).toBe(
      'refused'
    );
  });
});

describe('saving homework to hand in', () => {
  const hand_in = { [item]: { image: { min: 1, max: 3 } } };
  const deadline = '2026-12-28T13:00:00.000Z';
  const save = (details: object) =>
    write({
      homework_content: homework,
      homework_details: { note: null, items: {}, ...details },
    });

  it('keeps what to hand in and by when, for approvers too', () => {
    const saved = save({ hand_in, deadline });
    const stored = { note: null, items: {}, hand_in, deadline };
    expect(saved).toMatchObject({
      patch: { homework_details_content: stored },
      mediaIds: [],
    });
    const read = (homework_details_content: unknown) =>
      readHomeworkDetails({
        homework_content: homework,
        homework_details_content,
      });
    expect(read(stored)).toEqual(stored);
    // A question this version cannot read is not asked of families.
    expect(
      read({ hand_in: { [item]: { page: {} }, [other]: hand_in[item] } })
    ).toEqual({ note: null, items: {} });
    const digests = [stored, { ...stored, deadline: undefined }, null].map(
      (homework_details_content) =>
        postReviewDigest(
          {
            title: null,
            content: null,
            notes: null,
            homework_content: homework,
            homework_details_content,
          },
          { is_completed: null, notes: null, homework_results: {} }
        )
    );
    expect(new Set(digests).size).toBe(3);
  });

  it('refuses questions that are not listed and dates it cannot read', () => {
    expect(save({ hand_in: { [other]: hand_in[item] } })).toBeNull();
    expect(save({ hand_in: { [item]: {} } })).toBe('refused');
    expect(save({ deadline: 'Monday' })).toBe('refused');
  });
});

describe('reading a formatted post', () => {
  const post = {
    title: 'Lesson',
    content: 'Read',
    notes: null,
    formatted_content: bold('Read') as unknown,
    homework_content: [{ ...homework[0], description: 'Draw' }],
    homework_details_content: {
      note: { text: 'Be neat', content: bold('Be neat') },
      items: { [item]: bold('Draw') },
    } as unknown,
  };
  const check = { is_completed: true, notes: null, homework_results: {} };

  it('drops formatting once the plain text was edited elsewhere', () => {
    expect(readPostContent(post)).toEqual(bold('Read'));
    expect(readPostContent({ ...post, content: 'Write' })).toBeNull();
    expect(readHomeworkDetails(post).items[item]).toEqual(bold('Draw'));
    expect(
      readHomeworkDetails({ ...post, homework_content: homework })
    ).toEqual({
      note: { text: 'Be neat', content: bold('Be neat') },
      items: {},
    });
  });

  it('reads posts from before formatting existed', () => {
    expect(
      readPostContent({ content: 'Read', formatted_content: undefined })
    ).toBeNull();
    expect(readHomeworkDetails({ homework_content: homework })).toEqual({
      note: null,
      items: {},
    });
  });

  it('tells approvers apart every formatted change', () => {
    const seen = new Set(
      [
        post,
        { ...post, formatted_content: null },
        { ...post, homework_details_content: null },
        {
          ...post,
          homework_details_content: {
            note: { text: 'Be quick', content: null },
            items: { [item]: bold('Draw') },
          },
        },
      ].map((version) => postReviewDigest(version, check))
    );
    expect(seen.size).toBe(4);
  });
});
