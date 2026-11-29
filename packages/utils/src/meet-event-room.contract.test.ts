import { describe, expect, it } from 'vitest';
import { createEventRoom, updateEventRoom } from './meet-event-room-contract';

const payload = {
  slug: 'contract-event',
  wsId: '8ea50000-0000-4000-8000-000000000004',
  title: 'Contract event',
  hostIds: ['8ea50000-0000-4000-8000-000000000001'],
};

describe('event room capacity', () => {
  it.each([0, 101])('rejects %i for both create and update', (capacity) => {
    expect(createEventRoom.safeParse({ ...payload, capacity }).success).toBe(
      false
    );
    expect(updateEventRoom.safeParse({ capacity }).success).toBe(false);
  });

  it.each([1, 100])('accepts %i for both create and update', (capacity) => {
    expect(createEventRoom.parse({ ...payload, capacity }).capacity).toBe(
      capacity
    );
    expect(updateEventRoom.parse({ capacity })).toEqual({ capacity });
  });
});

it('reserves edufest as both an explicit and an inferred alias', () => {
  expect(
    createEventRoom.safeParse({ ...payload, shortSlug: 'edufest' }).success
  ).toBe(false);
  expect(
    createEventRoom.safeParse({ ...payload, slug: 'edufest' }).success
  ).toBe(false);
  expect(
    createEventRoom.parse({ ...payload, shortSlug: 'edufest-meet' }).shortSlug
  ).toBe('edufest-meet');
});
