import { expect, test } from 'bun:test';
import { type Notices, useNotices } from '../src/ui/lib/use-notices';
import type { SavedNote } from '../src/ui/routes/remembered/calls';
import { type Back, useMemoryChanges } from '../src/ui/routes/remembered/changes';
import { memoryDraft } from '../src/ui/routes/remembered/draft';
import { lumenPage } from './lumen-rows-page';

const { app, mount, settle } = lumenPage();
const note: SavedNote = {
  ...{ id: 'a', title: 'Tea', body: 'Green', origin: 'user', editedBy: null },
  ...{ createdAt: 1, updatedAt: 7 },
};
type Made = ReturnType<typeof useMemoryChanges>;

async function shown() {
  let made = null as unknown as Made;
  let notices = null as unknown as Notices<Back>;
  const page = await mount(() => {
    notices = useNotices<Back>();
    made = useMemoryChanges(notices);
    return (
      <p>
        {made.draft ? 'form is open' : 'no form'} {notices.notice?.text}{' '}
        {notices.last?.text}
      </p>
    );
  });
  return { page, made: () => made, notices: () => notices };
}

test('a change that waited never closes a form that was opened since', async () => {
  const { page, made } = await shown();
  const typed = { of: null, title: 'Coffee', body: '' };
  const late = {
    'remembered.remove': { undoMs: 300_000 },
    'remembered.bringBack': null,
  };
  try {
    for (const [name, value] of Object.entries(late)) {
      let end = () => {};
      app.answer = () =>
        new Promise((resolve) => {
          end = () => resolve({ ok: true, value: { value } });
        });
      const running =
        name === 'remembered.remove' ? made().remove(note) : made().undo({ memory: 'a' });
      await settle();
      expect(app.asked.at(-1)?.name).toBe(name);
      made().write(null);
      memoryDraft.keep(typed);
      await settle();
      end();
      await running;
      await settle();
      expect(page.html()).toContain('form is open');
      expect(memoryDraft.kept()).toEqual(typed);
    }
    expect(page.html()).toContain('The memory is back');
    // The form's own save does close it.
    made().onSend().done('added');
    await settle();
    expect(page.html()).toContain('no form');
  } finally {
    memoryDraft.keep(null);
    await page.end();
  }
});

test('Undo is offered only while it can work', async () => {
  const { page, made, notices } = await shown();
  const say = (value: object) => {
    app.answer = () => ({ ok: true, value });
  };
  try {
    say({ value: { undoMs: 9_000 } });
    await made().remove(note);
    await settle();
    expect(notices().last).toBeUndefined();
    expect(page.html()).toContain('The memory was deleted');
    say({ value: { undoMs: 60_000 } });
    const before = Date.now();
    await made().remove(note);
    await settle();
    const until = notices().last?.until ?? 0;
    expect(until - before).toBeGreaterThanOrEqual(50_000);
    expect(until - Date.now()).toBeLessThanOrEqual(50_000);
    say({ code: 'memory_changed' });
    await made().remove(note);
    await settle();
    expect(page.html()).toContain('so it wasn’t deleted');
    expect(app.asked.at(-1)?.values).toEqual({ id: 'a', seen: 7 });
  } finally {
    await page.end();
  }
});
