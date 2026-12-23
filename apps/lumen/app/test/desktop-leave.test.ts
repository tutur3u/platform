import { expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { guardLeaving, holdLeaving, RecordDrafts } from '../src/ui/lib/record-drafts';

const { mayLeave, askOnLeave } = createRequire(import.meta.url)('../desktop/leave.cjs');

/** A window whose page is only its `beforeunload` listeners. */
function fixture(answer = 0) {
  const page = new EventTarget() as EventTarget & { lumenUnsaved?: () => boolean };
  const asked: { buttons: string[] }[] = [];
  const listeners: Record<string, (event: { preventDefault: () => void }) => void> = {};
  const win = { isDestroyed: () => false, webContents: {
    executeJavaScript: async (code: string) => new Function('window', `return ${code}`)(page) as unknown,
    on: (name: string, listener: (typeof listeners)[string]) => { listeners[name] = listener; },
  } };
  const dialog = {
    showMessageBox: async (_: unknown, words: { buttons: string[] }) => { asked.push(words); return { response: answer }; },
    showMessageBoxSync: (_: unknown, words: { buttons: string[] }) => { asked.push(words); return answer; },
  };
  return { page, win, dialog, asked, listeners };
}

test('quitting asks only while record text is not saved, and going back is the first choice', async () => {
  const { page, win, dialog, asked } = fixture();
  const drafts = new RecordDrafts();
  guardLeaving(page, drafts);
  expect(await mayLeave(win, dialog, false)).toBe(true);
  drafts.type('a', 'title', 'New words', 'Old words');
  expect(await mayLeave(win, dialog, false)).toBe(false);
  expect(await mayLeave(win, dialog, true)).toBe(false);
  expect(asked).toMatchObject([{ defaultId: 0, cancelId: 0 }, { defaultId: 0, cancelId: 0 }]);
  expect(asked[0]!.buttons[0]).toBe('Go back');
  drafts.drop('a');
  const done = holdLeaving();
  expect(await mayLeave(win, dialog, false)).toBe(false);
  done();
  expect(await mayLeave(win, dialog, false)).toBe(true);
  page.lumenUnsaved = () => true;
  expect(await mayLeave(win, dialog, false)).toBe(false);
  expect(asked).toHaveLength(4);
});

test('the person can leave without saving, and a page that never answers does not keep Lumen open', async () => {
  const { page, win, dialog, asked, listeners } = fixture(1);
  const drafts = new RecordDrafts();
  guardLeaving(page, drafts);
  drafts.type('a', 'title', 'New words', 'Old words');
  expect(await mayLeave(win, dialog, false)).toBe(true);
  expect(asked).toHaveLength(1);
  let left = 0;
  askOnLeave(win, dialog, () => false);
  listeners['will-prevent-unload']!({ preventDefault: () => { left += 1; } });
  expect(left).toBe(1);
  win.webContents.executeJavaScript = () => new Promise(() => {});
  expect(await mayLeave(win, dialog, false, 20)).toBe(true);
  win.webContents.executeJavaScript = () => Promise.reject(new Error('gone'));
  expect(await mayLeave(win, dialog, false)).toBe(true);
  expect(asked).toHaveLength(2);
});

test('closing the window or opening another project stays when the person goes back', () => {
  const { win, dialog, listeners } = fixture(0);
  let left = 0;
  askOnLeave(win, dialog, () => true);
  listeners['will-prevent-unload']!({ preventDefault: () => { left += 1; } });
  expect(left).toBe(0);
});
