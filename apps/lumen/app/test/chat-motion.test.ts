import { expect, test } from 'bun:test';
import { browserPage } from './browser-page';

const page = browserPage();

test('the system, Lumen and the conversation can each ask for no movement', async () => {
  const [{ glide }, { scrollBehavior, setConversationPreferences }] = await Promise.all([import('../src/ui/components/chat-motion'), import('../src/ui/components/conversation-preferences')]);
  let moved: unknown[] = [];
  const elements = (globalThis.Element as unknown as { prototype: object }).prototype;
  Object.assign(elements, { animate: (frames: unknown) => { moved.push(frames); } });
  const view = page.document.createElement('div');
  view.innerHTML = '<div class="chat-glide"><div class="chat-log"></div></div>';
  Object.defineProperty(view, 'clientHeight', { value: 600 });
  const goes = (by = 40) => { moved = []; glide(view as unknown as HTMLElement, by); return [scrollBehavior(), moved.length]; };
  const system = (reduce: boolean) => { (page as unknown as { matchMedia: unknown }).matchMedia = () => ({ matches: reduce, addEventListener() {}, removeEventListener() {} }); };
  const { classList } = page.document.documentElement;
  try {
    expect(goes()).toEqual(['smooth', 1]);
    // Further than the window is high, the thread is simply there.
    expect(goes(601)).toEqual(['smooth', 0]);
    system(true);
    expect(goes()).toEqual(['auto', 0]);
    system(false);
    classList.add('reduce-motion');
    expect(goes()).toEqual(['auto', 0]);
    classList.remove('reduce-motion');
    setConversationPreferences({ animations: false });
    expect(goes()).toEqual(['auto', 0]);
  } finally {
    // Every test file of a run shares these elements.
    Reflect.deleteProperty(elements, 'animate');
    system(false);
    classList.remove('reduce-motion');
    setConversationPreferences({ animations: true });
  }
});
