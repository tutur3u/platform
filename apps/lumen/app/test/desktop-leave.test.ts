import { expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import { guardLeaving, holdLeaving, RecordDrafts } from '../src/ui/lib/record-drafts';

const { mayLeave, askOnLeave, answered, hurry } = createRequire(import.meta.url)('../desktop/leave.cjs');

/** A window whose page is only its `beforeunload` listeners. */
function fixture(answer = 0) {
  const page = new EventTarget() as EventTarget & { lumenUnsaved?: () => boolean; lumenAnswering?: () => Promise<boolean>; lumenOccupied?: () => Promise<boolean> };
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
  expect(await mayLeave(win, dialog, false, { patience: 20 })).toBe(true);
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

test('quitting asks while Lumen writes an answer, in its own words, and names unsaved text as well', async () => {
  const { page, win, dialog, asked } = fixture();
  page.lumenAnswering = async () => true;
  expect(await mayLeave(win, dialog, false)).toBe(false);
  expect(asked[0]).toMatchObject({ message: 'Lumen is still writing an answer.', buttons: ['Go back', 'Quit anyway'], defaultId: 0, cancelId: 0 });
  expect(await mayLeave(win, dialog, true)).toBe(false);
  expect(asked[1]!.buttons).toEqual(['Quay lại', 'Vẫn thoát']);
  page.lumenUnsaved = () => true;
  await mayLeave(win, dialog, false);
  expect(asked[2]).toMatchObject({ message: 'Some text is not saved yet, and Lumen is still writing an answer.', buttons: ['Go back', 'Leave without saving'], defaultId: 0, cancelId: 0 });
  await mayLeave(win, dialog, true);
  expect(asked[3]).toMatchObject({ message: 'Có nội dung chưa được lưu, và Lumen vẫn đang viết câu trả lời.', buttons: ['Quay lại', 'Rời đi, không lưu'] });
  // A page that cannot say whether it answers still says that text is not saved.
  page.lumenAnswering = () => new Promise(() => {});
  expect(await mayLeave(win, dialog, false, { patience: 20 })).toBe(false);
  expect(asked[4]).toMatchObject({ message: 'Some text is not saved yet.' });
  delete page.lumenUnsaved;
  page.lumenAnswering = async () => false;
  expect(await mayLeave(win, dialog, false)).toBe(true);
  page.lumenAnswering = async () => { throw new Error('gone'); };
  expect(await mayLeave(win, dialog, false)).toBe(true);
  page.lumenAnswering = () => new Promise(() => {});
  expect(await mayLeave(win, dialog, false, { patience: 20 })).toBe(true);
  expect(asked).toHaveLength(5);
});

/** A question nobody answers. The system closes it as "Go back" when its signal says so. */
const unanswered = (asked: unknown[]) => ({ showMessageBox: (_: unknown, words: { signal?: AbortSignal }) => new Promise((done) => {
  asked.push(words);
  words.signal?.addEventListener('abort', () => done({ response: 0 }));
}) });

test('nobody at the Mac: the question about an answer closes itself and Lumen quits, text still waits', async () => {
  const { page, win } = fixture();
  const asked: { detail: string }[] = [];
  page.lumenAnswering = async () => true;
  expect(await mayLeave(win, unanswered(asked), false, { wait: 20 })).toBe(true);
  expect(asked[0]!.detail).toContain('Lumen quits in 15 seconds');
  const open = mayLeave(win, unanswered(asked), false);
  while (asked.length < 2) await Bun.sleep(1);
  hurry();
  expect(await open).toBe(true);
  expect(await mayLeave(win, unanswered(asked), false, { off: true })).toBe(true);
  expect(asked).toHaveLength(2);
  page.lumenUnsaved = () => true;
  const text = mayLeave(win, unanswered(asked), false, { wait: 5 });
  expect(await Promise.race([text, Bun.sleep(60).then(() => 'still open')])).toBe('still open');
  expect(asked[2]!.detail).toBe('Leaving now loses that text and stops the answer. What is written of the answer so far is not saved.');
});

test('an update never asks about an answer: it is refused, and waits until the answer is there', async () => {
  const { page, win, dialog, asked } = fixture(1);
  let left = 3;
  page.lumenAnswering = async () => true;
  expect(await mayLeave(win, dialog, false, { update: true })).toBe(false);
  page.lumenOccupied = page.lumenAnswering = async () => --left > 0;
  // Unsaved text does not hide the answer. Its own question comes afterwards.
  page.lumenUnsaved = () => true;
  expect(await answered(win, { every: 1 })).toBe(true);
  expect(left).toBe(0);
  page.lumenOccupied = page.lumenAnswering = async () => true;
  expect(await answered(win, { every: 1, most: 3 })).toBe(false);
  expect(asked).toHaveLength(0);
  const waiting = answered(win, { every: 1 });
  win.isDestroyed = () => true;
  expect(await waiting).toBe(false);
});

test('an update waits when nobody can say whether an answer is being written', async () => {
  const { page, win, dialog, asked } = fixture(1);
  const unsure = [() => new Promise<boolean>(() => {}), async () => { throw new Error('internal_error'); }, undefined];
  for (const say of unsure) {
    page.lumenOccupied = page.lumenAnswering = say;
    expect(await answered(win, { every: 1, most: 1, patience: 20 })).toBe(false);
    expect(await mayLeave(win, dialog, false, { update: true, patience: 20 })).toBe(false);
  }
  win.webContents.executeJavaScript = () => Promise.reject(new Error('gone'));
  expect(await answered(win, { every: 1, most: 1, patience: 20 })).toBe(false);
  expect(asked).toHaveLength(0);
});

test('an update that had to wait also waits for what began meanwhile, and one that did not goes at once', async () => {
  const { page, win, dialog } = fixture(1);
  page.lumenAnswering = async () => false;
  page.lumenOccupied = async () => true;
  expect(await answered(win, { every: 1, most: 1 })).toBe(true);
  let looks = 0;
  page.lumenAnswering = async () => true;
  page.lumenOccupied = async () => ++looks < 4;
  expect(await answered(win, { every: 1 })).toBe(true);
  expect(looks).toBe(4);
  // An answer that began while the question about text was open keeps Lumen open.
  page.lumenAnswering = async () => false;
  page.lumenUnsaved = () => true;
  const asks = { showMessageBox: async () => { page.lumenAnswering = async () => true; return { response: 1 }; } };
  expect(await mayLeave(win, asks, false, { update: true })).toBe(false);
  page.lumenAnswering = async () => false;
  expect(await mayLeave(win, dialog, false, { update: true })).toBe(true);
});
