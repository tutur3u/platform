import { describe, expect, it } from 'vitest';
import {
  EVENT_ROOM_FORM_DEFAULTS,
  type EventRoomFormValues,
  eventRoomFormSchema,
  formValuesToCreateInput,
  formValuesToUpdate,
  parseAccountIds,
  slugifyEventRoomTitle,
} from './event-room-form-schema';

const WS = 'a65cebd7-3a8c-4883-a3d9-82f9703d652f';
const HOST = '1b4e28ba-2fa1-11d2-883f-0016d3cca427';
const GUEST = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

function values(overrides: Partial<EventRoomFormValues> = {}) {
  return {
    ...EVENT_ROOM_FORM_DEFAULTS,
    wsId: WS,
    title: 'EduFest 2026',
    slug: 'edufest-2026',
    hostIds: [HOST],
    ...overrides,
  };
}

function fieldError(field: keyof EventRoomFormValues, input = values()) {
  const result = eventRoomFormSchema.safeParse(input);
  return result.success
    ? null
    : (result.error.issues.find((issue) => issue.path[0] === field)?.message ??
        null);
}

describe('event room slug rules', () => {
  it.each(['edu', 'edufest-2026', 'a1-b2-c3', 'x'.repeat(64)])(
    'accepts %s',
    (slug) => expect(fieldError('slug', values({ slug }))).toBeNull()
  );

  it.each([
    'ab',
    'x'.repeat(65),
    'EduFest',
    '-edufest',
    'edu--fest',
    'edu_fest',
    'hội-chợ',
    'admin',
    'meet',
  ])('rejects %s', (slug) =>
    expect(fieldError('slug', values({ slug }))).toBe('slug_format')
  );

  it('suggests a valid slug from a Vietnamese title', () => {
    const slug = slugifyEventRoomTitle('  Hội chợ Giáo dục — Đà Nẵng 2026! ');
    expect(slug).toBe('hoi-cho-giao-duc-da-nang-2026');
    expect(fieldError('slug', values({ slug }))).toBeNull();
  });
});

describe('event room form values', () => {
  it('requires an owning workspace and a host', () => {
    expect(fieldError('wsId', values({ wsId: '' }))).toBe('workspace_required');
    expect(fieldError('hostIds', values({ hostIds: [] }))).toBe(
      'hosts_required'
    );
  });

  it.each([
    ['100', true],
    ['1', true],
    ['', false],
    ['0', false],
    ['101', false],
    ['12.5', false],
  ])('validates capacity %j', (capacity, ok) =>
    expect(fieldError('capacity', values({ capacity })) === null).toBe(ok)
  );

  it('creates a payload the shared contract accepts, defaulting the alias', () => {
    const result = formValuesToCreateInput(
      values({ allowlistUserIds: [GUEST] })
    );
    expect(result).toEqual({
      ok: true,
      payload: expect.objectContaining({
        wsId: WS,
        slug: 'edufest-2026',
        hostIds: [HOST],
        allowlistUserIds: [],
        capacity: 100,
        accessMode: 'signed_in',
      }),
    });
    expect(result.ok && 'shortSlug' in result.payload).toBe(false);
  });

  it('flags the short link when a long slug has no alias that fits', () => {
    expect(formValuesToCreateInput(values({ slug: 'x'.repeat(40) }))).toEqual({
      ok: false,
      fields: ['shortSlug'],
    });
    expect(
      formValuesToCreateInput(
        values({ slug: 'x'.repeat(40), shortSlug: 'edufest-meet' })
      ).ok
    ).toBe(true);
  });

  it('patches only edited settings and never create-only fields', () => {
    expect(formValuesToUpdate(values(), {})).toBeNull();
    expect(
      formValuesToUpdate(values({ title: 'Main stage', slug: 'other' }), {
        title: true,
        slug: true,
      })
    ).toEqual({ ok: true, payload: { title: 'Main stage' } });
    expect(
      formValuesToUpdate(
        values({ accessMode: 'link', allowlistUserIds: [GUEST] }),
        { accessMode: true }
      )
    ).toEqual({
      ok: true,
      payload: { accessMode: 'link', allowlistUserIds: [] },
    });
  });

  it('parses pasted account IDs and keeps the rest for correction', () => {
    expect(parseAccountIds(`${HOST.toUpperCase()}, nope\n${GUEST}`)).toEqual({
      ids: [HOST, GUEST],
      rejected: ['nope'],
    });
  });
});
