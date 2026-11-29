import { meetEventRoomInputSchema } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { describe, expect, it } from 'vitest';
import {
  EVENT_ROOM_FORM_DEFAULTS,
  type EventRoomFormValues,
  eventRoomFormSchema,
  formValuesToEventRoomInput,
  parseAllowlistEntry,
  slugifyEventRoomTitle,
} from './event-room-form-schema';

function values(overrides: Partial<EventRoomFormValues> = {}) {
  return {
    ...EVENT_ROOM_FORM_DEFAULTS,
    title: 'EduFest 2026',
    slug: 'edufest-2026',
    ...overrides,
  };
}

function slugError(slug: string) {
  const result = eventRoomFormSchema.safeParse(values({ slug }));
  return result.success
    ? null
    : result.error.issues.find((issue) => issue.path[0] === 'slug')?.message;
}

describe('event room slug rules', () => {
  it.each(['edu', 'edufest-2026', 'a1-b2-c3', 'x'.repeat(64)])(
    'accepts %s',
    (slug) => expect(slugError(slug)).toBeNull()
  );

  it.each([
    ['ab', 'slug_length'],
    ['x'.repeat(65), 'slug_length'],
    ['EduFest', 'slug_format'],
    ['edu fest', 'slug_format'],
    ['-edufest', 'slug_format'],
    ['edufest-', 'slug_format'],
    ['edu--fest', 'slug_format'],
    ['edu_fest', 'slug_format'],
    ['hội-chợ', 'slug_format'],
  ])('rejects %s with %s', (slug, message) =>
    expect(slugError(slug)).toBe(message)
  );

  it('matches the API contract for every accepted slug', () => {
    const input = formValuesToEventRoomInput(values());
    expect(meetEventRoomInputSchema.safeParse(input).success).toBe(true);
    expect(
      meetEventRoomInputSchema.safeParse({ ...input, slug: 'Edu--Fest' })
        .success
    ).toBe(false);
  });

  it('suggests a valid slug from a Vietnamese title', () => {
    const slug = slugifyEventRoomTitle('  Hội chợ Giáo dục — Đà Nẵng 2026! ');
    expect(slug).toBe('hoi-cho-giao-duc-da-nang-2026');
    expect(slugError(slug)).toBeNull();
  });
});

describe('event room form values', () => {
  it('requires at least one entry for allowlist access', () => {
    const result = eventRoomFormSchema.safeParse(
      values({ accessMode: 'allowlist', allowlist: [] })
    );
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({
      path: ['allowlist'],
      message: 'allowlist_required',
    });
  });

  it.each([
    ['', true],
    ['500', true],
    ['0', false],
    ['10001', false],
    ['12.5', false],
  ])('validates capacity %j', (capacity, ok) =>
    expect(eventRoomFormSchema.safeParse(values({ capacity })).success).toBe(ok)
  );

  it('maps hosts to ids, empty capacity to null and drops an unused allowlist', () => {
    expect(
      formValuesToEventRoomInput(
        values({
          hosts: [{ id: 'u1', displayName: 'An', email: null }],
          allowlist: ['guest@example.com'],
          capacity: '',
        })
      )
    ).toMatchObject({ hosts: ['u1'], allowlist: [], capacity: null });
  });

  it('normalizes allowlist emails and domains', () => {
    expect(parseAllowlistEntry(' Guest@Example.com ')).toBe(
      'guest@example.com'
    );
    expect(parseAllowlistEntry('@tuturuuu.com')).toBe('@tuturuuu.com');
    expect(parseAllowlistEntry('not-an-email')).toBeNull();
    expect(parseAllowlistEntry('@localhost')).toBeNull();
  });
});
