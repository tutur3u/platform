import { describe, expect, it } from 'vitest';
import {
  isTypingTarget,
  reviewShortcutFor,
  type ShortcutKeyEvent,
} from './shortcuts';

const press = (key: string, extra: Partial<ShortcutKeyEvent> = {}) =>
  reviewShortcutFor({
    key,
    target: document.body,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    defaultPrevented: false,
    ...extra,
  });

const element = (html: string, selector: string) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.append(host);
  return host.querySelector(selector);
};

describe('reviewShortcutFor', () => {
  it('maps 1, 2, E and 3 to the four answers, Left to back and Right to forward', () => {
    expect(press('1')).toBe('wrong');
    expect(press('2')).toBe('unsure');
    expect(press('e')).toBe('fix');
    expect(press('E')).toBe('fix');
    expect(press('3')).toBe('correct');
    expect(press('ArrowLeft')).toBe('back');
    expect(press('ArrowRight')).toBe('forward');
    expect(press('4')).toBeNull();
    expect(press('Enter')).toBeNull();
  });

  it.each([
    ['<input />', 'input'],
    ['<input type="search" />', 'input'],
    ['<textarea></textarea>', 'textarea'],
    ['<select><option>a</option></select>', 'select'],
    ['<div contenteditable="true"><span>x</span></div>', 'span'],
    ['<div role="textbox"><b>x</b></div>', 'b'],
    ['<div role="combobox"></div>', 'div'],
    ['<div role="dialog"><button>x</button></div>', 'button'],
    ['<div role="menu"><div role="menuitem">x</div></div>', '[role=menuitem]'],
    ['<div role="listbox"><div role="option">x</div></div>', '[role=option]'],
    ['<div role="slider" tabindex="0"></div>', 'div'],
    ['<div role="radiogroup"><button role="radio">x</button></div>', 'button'],
    ['<div role="tablist"><button role="tab">x</button></div>', 'button'],
    [
      '<div role="menubar"><div role="menuitem">x</div></div>',
      '[role=menuitem]',
    ],
    ['<div role="grid"><div role="gridcell">x</div></div>', '[role=gridcell]'],
    ['<div role="tree"><div role="treeitem">x</div></div>', '[role=treeitem]'],
  ])('never fires while typing or in an overlay: %s', (html, selector) => {
    const target = element(html, selector);
    expect(target).not.toBeNull();
    expect(isTypingTarget(target)).toBe(true);
    for (const key of ['1', '2', '3', 'e', 'E', 'ArrowLeft', 'ArrowRight'])
      expect(press(key, { target })).toBeNull();
  });

  it('fires from buttons and the page body', () => {
    expect(
      press('3', { target: element('<button>Correct</button>', 'button') })
    ).toBe('correct');
    expect(isTypingTarget(null)).toBe(false);
  });

  it('ignores modified, repeated, composing and handled presses', () => {
    expect(press('1', { ctrlKey: true })).toBeNull();
    expect(press('1', { metaKey: true })).toBeNull();
    expect(press('1', { altKey: true })).toBeNull();
    expect(press('1', { repeat: true })).toBeNull();
    expect(press('1', { isComposing: true })).toBeNull();
    expect(press('1', { defaultPrevented: true })).toBeNull();
  });
});
