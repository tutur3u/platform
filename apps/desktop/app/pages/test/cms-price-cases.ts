import type { PriceFixture } from './cms-calls.test';

export function registerPriceCases({
  test,
  expect,
  opened,
  draft,
  isDirty,
  changeOne,
}: PriceFixture) {
  test('a number that is not clear keeps the page open, while all the rest is saved', async () => {
    const { sheet, type, there, erase } = await opened();
    sheet.hold('price', true);
    type('beside it');
    expect(await sheet.flush()).toBe(false);
    expect([
      await there(),
      isDirty(sheet.now()),
      sheet.waits(),
      sheet.canFinish(),
    ]).toEqual(['beside it', false, true, false]);
    expect(await erase()).toBe(false);
    expect(await there()).toBe('beside it');
    await sheet.discard();
    expect([sheet.waits(), await sheet.flush()]).toEqual([false, true]);
    sheet.hold('price', true);
    sheet.hold('price', false);
    expect(sheet.canFinish()).toBe(true);
  });

  const priceIn = (one: { content: unknown }) =>
    (one.content as { profile_data: { price?: number } }).profile_data.price;
  /** One piece of content with a price of 200000 that somebody types over. */
  async function priced() {
    const one = await opened();
    const { all, id, sheet } = one;
    const at = (value?: number) => (before: typeof draft) => ({
      ...before,
      content: {
        ...before.content,
        profile_data: value === undefined ? {} : { price: value },
      },
    });
    sheet.edit(at(200_000));
    await sheet.flush();
    return {
      ...one,
      price: () => priceIn(sheet.now().draft),
      kept: () => {
        const { content } = all.get(id) as { content: unknown };
        return priceIn({
          content: typeof content === 'string' ? JSON.parse(content) : content,
        });
      },
      digits(value?: number, before: number | undefined = 200_000) {
        sheet.type('price', at(before));
        sheet.edit(at(value));
      },
      left: () => sheet.type('price'),
    };
  }

  test('a pause in the middle of a number saves all the rest, and the number when its field is left', async () => {
    const { sheet, type, there, kept, digits, left } = await priced();
    type('beside it');
    digits(150);
    expect(await sheet.autosave()).toBe(true);
    expect([await there(), kept(), sheet.onlyTyping()]).toEqual([
      'beside it',
      200_000,
      true,
    ]);
    expect([isDirty(sheet.now()), sheet.waits()]).toEqual([true, true]);
    digits(150_000);
    left();
    expect(sheet.onlyTyping()).toBe(false);
    expect(await sheet.autosave()).toBe(true);
    expect([kept(), isDirty(sheet.now())]).toEqual([150_000, false]);
    // Leaving the page or closing the app takes the number as it stands.
    digits(12, 150_000);
    expect(await sheet.flush()).toBe(true);
    expect(kept()).toBe(12);
  });

  test('first digits that were saved on closing never win over the number from before', async () => {
    for (const mode of ['full', 'locked'] as const) {
      const { at, sheet, kept, price, digits, left } = await priced();
      digits(150);
      await sheet.flush();
      expect(kept()).toBe(150);
      // The last key made it unclear, so the number from before is put back, and that save fails.
      digits(200_000);
      sheet.hold('price', true);
      left();
      at.mode = mode;
      expect(await sheet.flush()).toBe(false);
      at.mode = 'open';
      expect(await sheet.discard()).toBe(true);
      expect(price()).toBe(200_000);
      // And once more, when this save fails as well.
      at.mode = 'full';
      await sheet.flush();
      if (isDirty(sheet.now())) await sheet.discard();
      expect(price()).toBe(200_000);
      at.mode = 'open';
      await sheet.retry();
      expect(kept()).toBe(200_000);
    }
  });

  test('discarding goes back to a number that was finished, and only that far', async () => {
    const { at, sheet, type, kept, price, digits, left } = await priced();
    digits(5);
    left();
    await sheet.flush();
    type('refused');
    at.mode = 'full';
    await sheet.flush();
    await sheet.discard();
    expect([price(), kept(), isDirty(sheet.now())]).toEqual([5, 5, false]);
    // Two finished numbers that were both refused: the kept one is the way back.
    digits(6, 5);
    left();
    await sheet.flush();
    digits(7, 6);
    left();
    await sheet.flush();
    await sheet.discard();
    expect([price(), isDirty(sheet.now())]).toEqual([5, false]);
  });

  test('discarding after a lost answer never puts an old number over one that somebody else wrote', async () => {
    for (const isOther of [true, false]) {
      const { all, at, id, sheet, kept, price, digits, left } = await priced();
      digits(6);
      left();
      at.mode = 'lost';
      expect(await sheet.flush()).toBe(false);
      at.mode = 'open';
      if (isOther) {
        const { changed_at } = all.get(id) as { changed_at: number };
        const theirs = { ...draft.content, profile_data: { price: 9 } };
        await changeOne(
          'cms-entry',
          id,
          { ...draft, content: theirs },
          changed_at
        );
      }
      expect(await sheet.discard()).toBe(true);
      const wanted = isOther ? 9 : 200_000;
      expect([price(), isDirty(sheet.now())]).toEqual([wanted, !isOther]);
      expect(await sheet.flush()).toBe(true);
      expect(kept()).toBe(wanted);
    }
  });

  test('only a sheet that nothing holds back may be left to save itself', async () => {
    const { at, sheet, type } = await opened();
    type('goes on');
    expect(sheet.canFinish()).toBe(true);
    at.mode = 'full';
    await sheet.flush();
    expect(sheet.canFinish()).toBe(false);
  });

  test('the message that offers to discard a number is only for a number, never for words that wait too', async () => {
    const { at, sheet, type } = await opened();
    sheet.hold('price', true);
    expect(sheet.onlyHeld()).toBe(true);
    at.mode = 'full';
    type('not saved');
    expect(await sheet.flush()).toBe(false);
    expect(sheet.onlyHeld()).toBe(false);
  });
}
