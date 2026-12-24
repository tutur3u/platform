import { expect, test } from 'bun:test';
import { isGone, isStray } from '../src/ui/lib/grow';
import { browserPage } from './browser-page';

const { document } = browserPage();

const press = (at: number, x = 100, y = 100) => ({ at, x, y });

test('the second half of a double click is stray on what the first one opened', () => {
  expect(isStray(press(0), press(90), 20)).toBe(true);
  // A hand moves a little between the two.
  expect(isStray(press(0), press(200, 103, 98), 20)).toBe(true);
});

test('the second half is stray on the page when the first one closed what lay over it', () => {
  expect(isStray(press(0), press(90), undefined, true)).toBe(true);
  expect(isStray(press(0), press(250), undefined, true)).toBe(true);
  expect(isStray(press(0), press(600), undefined, true)).toBe(false);
  expect(isStray(press(0), press(90, 180, 140), undefined, true)).toBe(false);
  // A slow double click, as the computer counts it.
  expect(isStray(press(0), press(900), undefined, true, 2000)).toBe(true);
});

test('every other press is meant', () => {
  // Quickly on another place.
  expect(isStray(press(0), press(90, 180, 140), 20)).toBe(false);
  // On the same place, once there was time to look.
  expect(isStray(press(0), press(600), 20)).toBe(false);
  // Twice on a word in a dialog that was open before.
  expect(isStray(press(1000), press(1090), 20)).toBe(false);
  // Not on something that opened, or the first press of all.
  expect(isStray(press(0), press(90), undefined)).toBe(false);
  expect(isStray(undefined, press(90), 20)).toBe(false);
});

test('a closed choice in an open dialog does not make the dialog gone', () => {
  const place = document.createElement('div');
  document.body.append(place);
  const first = (html: string) => { place.innerHTML = html; return place.firstElementChild!; };
  expect(isGone(first('<div data-slot="dialog-content" data-state="open"><button data-state="closed">30 days</button></div>'))).toBe(false);
  expect(isGone(first('<div data-slot="dialog-content" data-state="closed"><button data-state="closed">30 days</button></div>'))).toBe(true);
  // Around a menu, only what stands in the wrapper knows that it closed.
  expect(isGone(first('<div data-radix-popper-content-wrapper=""><div role="menu" data-state="open"></div></div>'))).toBe(false);
  const menu = first('<div data-radix-popper-content-wrapper=""><div role="menu" data-state="closed"></div></div>');
  expect(isGone(menu)).toBe(true);
  place.remove();
  expect(isGone(first('<div data-slot="dialog-content" data-state="open"></div>'))).toBe(true);
});
