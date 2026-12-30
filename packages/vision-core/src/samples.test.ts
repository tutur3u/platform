import { describe, expect, it } from 'vitest';
import { BadBoard, photosOf, readBoard, writeBoard } from './board.ts';
import { BadPhoto, cleanWebp, photoId, readCleanPhoto } from './photo.ts';
import {
  badBoards,
  badPhotos,
  goodBoards,
  goodPhotos,
  sampleBoard,
  sampleId,
} from './samples.ts';

describe('photos', () => {
  it.each(goodPhotos)('keeps $name as it is', ({ bytes, size }) => {
    const { id, width, height } = readCleanPhoto(bytes);
    expect([width, height]).toEqual(size);
    expect(cleanWebp(bytes).bytes.equals(bytes)).toBe(true);
    expect(id).toBe(photoId(bytes));
  });

  it.each(badPhotos)('refuses one $name', ({ bytes, cleanable }) => {
    expect(() => readCleanPhoto(bytes)).toThrow(BadPhoto);
    if (cleanable) readCleanPhoto(cleanWebp(bytes).bytes);
    else expect(() => cleanWebp(bytes)).toThrow(BadPhoto);
  });

  it('gives every photo the ID that the app gives it', () => {
    // Worked out by hand, so neither side can change the rule alone.
    expect(photoId(goodPhotos[1]?.bytes ?? new Uint8Array())).toBe(
      '05177980-1573-8d25-b3a4-b47f68e7de69'
    );
    expect(new Set(goodPhotos.map(({ bytes }) => photoId(bytes))).size).toBe(
      goodPhotos.length
    );
  });
});

describe('boards', () => {
  it.each(goodBoards)('reads $name and writes the same', ({ text, photos }) => {
    const board = readBoard(text);
    expect(writeBoard(board)).toBe(text);
    expect(photosOf(board)).toEqual(photos);
  });

  it.each(badBoards)('refuses one with $name', ({ text, why }) => {
    let error: unknown;
    try {
      readBoard(text);
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toBeInstanceOf(BadBoard);
    expect((error as BadBoard).why).toBe(why);
  });

  it('writes a board without the name of a linked habit', () => {
    const [, board] = goodBoards;
    const named = board?.text.replace('"name":""', '"name":"My habit"') ?? '';
    expect(named).toContain('My habit');
    expect(writeBoard(readBoard(named))).toBe(board?.text);
    expect(readBoard(sampleBoard([], 2, [{ id: sampleId(1), v: 1 }])).format).toBe(2);
  });
});
