import { describe, expect, it } from 'vitest';
import {
  checkAnswers,
  type HandInFile,
  HandInSchema,
  takesFile,
} from './homework-hand-in';

const id = (n: number) =>
  `a8900000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [photos, talk] = [id(1), id(2)];
const handIns = {
  [photos]: { image: { min: 1, max: 2 } },
  [talk]: {
    video: { min: 0, max: 1, minutes: 2 },
    text: { required: true },
  },
};
const image = (n: number, itemId = photos): HandInFile => ({
  id: id(n),
  itemId,
  kind: 'image',
  mime: 'image/jpeg',
  seconds: null,
});
const files = [image(11), image(12), image(13), image(14, talk)];
const check = (answers: object, complete = true) =>
  checkAnswers(handIns, answers as never, files, complete);
const answer = (list: number[], text = '') => ({ files: list.map(id), text });

describe('what a question asks for', () => {
  it('takes a mix of kinds within the limits', () => {
    for (const asked of [
      {
        image: { min: 1, max: 10, types: ['image/png'] },
        pdf: { min: 0, max: 3 },
      },
      { video: { min: 1, max: 3, minutes: 3 } },
      { text: { required: false } },
    ]) {
      expect(HandInSchema.safeParse(asked).success).toBe(true);
    }
    for (const asked of [
      {},
      { image: undefined },
      { image: { min: 3, max: 2 } },
      { image: { min: 0, max: 0 } },
      { image: { min: 1, max: 11 } },
      { image: { min: 1, max: 1, types: [] } },
      { image: { min: 1, max: 1, types: ['image/svg+xml'] } },
      { video: { min: 1, max: 1, minutes: 4 } },
      { video: { min: 1, max: 1 } },
      { page: { min: 1, max: 1 } },
    ]) {
      expect(HandInSchema.safeParse(asked).success).toBe(false);
    }
  });

  it('takes only files of a kind, type and length it asks for', () => {
    const video = { kind: 'video', mime: 'video/mp4', seconds: 120 } as const;
    expect(takesFile(handIns[talk], video)).toBe(true);
    expect(takesFile(handIns[talk], { ...video, seconds: 123 })).toBe(false);
    expect(takesFile(handIns[talk], { ...video, mime: 'video/webm' })).toBe(
      false
    );
    expect(takesFile(handIns[photos], video)).toBe(false);
    expect(takesFile(undefined, video)).toBe(false);
    expect(
      takesFile({ image: { min: 1, max: 1, types: ['image/png'] } }, image(1))
    ).toBe(false);
  });
});

describe('answers', () => {
  it('are complete once every required part is there', () => {
    expect(check({ [photos]: answer([11]), [talk]: answer([], 'Hi') })).toBe(
      'ok'
    );
    expect(check({ [photos]: answer([11]) })).toBe('missing');
    expect(check({ [talk]: answer([], 'Hi') })).toBe('missing');
    expect(check({ [photos]: answer([11]) }, false)).toBe('ok');
  });

  it('cannot be handed in empty, even when nothing is required', () => {
    const optional = { [photos]: { image: { min: 0, max: 1 } } };
    expect(checkAnswers(optional, {}, files, true)).toBe('missing');
    expect(checkAnswers(optional, {}, files, false)).toBe('ok');
  });

  it('name only files uploaded for that question, once, within the limit', () => {
    for (const wrong of [
      { [photos]: answer([11, 12, 13]) },
      { [photos]: answer([11, 11]) },
      { [photos]: answer([14]) },
      { [photos]: answer([99]) },
      { [photos]: answer([11], 'not asked for') },
      { [talk]: answer([14], 'Hi') },
      { [id(3)]: answer([]) },
    ]) {
      expect(check(wrong, false)).toBe('invalid');
    }
  });
});
