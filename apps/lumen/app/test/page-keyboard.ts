/** What a page without a browser lacks: one element with the keyboard, selected words, a pointer, and a window that hears keys. */
export function pageKeyboard(page: object) {
  const shown = page as unknown as Window & typeof globalThis;
  const doc = shown.document;
  const proto = shown.HTMLElement.prototype as { focus: (this: Element, options?: FocusOptions) => void };
  const listeners = new Set<(event: KeyboardEvent) => void>();
  const keys = { active: null as Element | null, chosen: '', hover: true, moved: [] as (FocusOptions | undefined)[] };

  /** Until what it returns is called. */
  function use() {
    const before = { focus: proto.focus, matchMedia: shown.matchMedia, getSelection: shown.getSelection, add: shown.addEventListener, remove: shown.removeEventListener };
    Object.assign(keys, { active: null, chosen: '', hover: true, moved: [] });
    listeners.clear();
    const focus = (element: Element, options?: FocusOptions) => { if (!element.closest('[inert]')) { keys.active = element; keys.moved.push(options); } };
    proto.focus = function (options) { focus(this, options); };
    Object.defineProperty(doc, 'activeElement', { configurable: true, get: () => keys.active?.isConnected ? keys.active : doc.body });
    Object.assign(shown, {
      innerHeight: 900, innerWidth: 1440,
      matchMedia: (query: string) => ({ matches: query === '(hover: hover)' && keys.hover, addEventListener() {}, removeEventListener() {} }),
      getSelection: () => ({ toString: () => keys.chosen }),
      addEventListener(name: string, run: never, more: never) { if (name === 'keydown' && more === undefined) listeners.add(run); return before.add.call(shown, name, run, more); },
      removeEventListener(name: string, run: never, more: never) { listeners.delete(run); return before.remove.call(shown, name, run, more); },
    });
    return () => {
      proto.focus = before.focus;
      Object.assign(shown, { matchMedia: before.matchMedia, getSelection: before.getSelection, addEventListener: before.add, removeEventListener: before.remove });
      Reflect.deleteProperty(doc, 'activeElement');
    };
  }
  /** Presses a key at one place. */
  const type = (key: string, target: Element = doc.activeElement!, more: Partial<KeyboardEvent> = {}) => {
    for (const run of [...listeners]) run({ key, target, defaultPrevented: false, isComposing: false, metaKey: false, ctrlKey: false, altKey: false, ...more } as KeyboardEvent);
  };
  return { keys, use, type };
}
