import { expect, test } from 'bun:test';
import { ChangeNotice } from '../src/ui/components/change-notice';
import { createKeptDraft } from '../src/ui/lib/kept-draft';
import { type Notices, useNotices } from '../src/ui/lib/use-notices';
import { lumenPage } from './lumen-rows-page';

type Draft = { text: string };
const waiting = () => {
  let end: (code: string | null) => void = () => {};
  const answer = new Promise<string | null>((resolve) => {
    end = resolve;
  });
  return { answer, end };
};

const { mount } = lumenPage();

test('a late success drops only the draft that was sent', async () => {
  const drafts = createKeptDraft<Draft>(({ text }) => text !== '');
  for (const [typed, left] of [
    [{ text: 'a' }, null],
    [{ text: 'ab' }, { text: 'ab' }],
  ] as const) {
    drafts.keep({ text: 'a' });
    const { answer, end } = waiting();
    const sent = drafts.send({ text: 'a' }, () => answer);
    // Typed while it was sent, or after a lock had opened the form again.
    drafts.keep(typed);
    end(null);
    expect(await sent).toBeNull();
    expect(drafts.kept()).toEqual(left);
  }
  const failed = drafts.send({ text: 'ab' }, async () => 'unknown');
  expect(await failed).toBe('unknown');
  expect(drafts.kept()).toEqual({ text: 'ab' });
});

test('Undo outlasts other sentences, and ends with its account', async () => {
  let notices = null as unknown as Notices<string>;
  const undone: string[] = [];
  let clear: (reason?: 'account') => void = () => {};
  const { tuturuuu } = window as unknown as {
    tuturuuu: { onClear: (run: typeof clear) => () => void };
  };
  const { onClear } = tuturuuu;
  tuturuuu.onClear = (run) => {
    clear = run;
    return () => {};
  };
  const page = await mount(() => {
    notices = useNotices<string>();
    return (
      <ChangeNotice
        notices={notices}
        label="Undo"
        isBusy={false}
        onUndo={(undo) => undone.push(undo)}
      />
    );
  });
  try {
    notices.offer({ text: 'One is gone', undo: 'one' });
    notices.offer({ text: 'Two is gone', undo: 'two' });
    notices.say({ text: 'Saved' });
    await page.until('Two is gone');
    expect(page.html()).toContain('Saved');
    expect(page.html()).not.toContain('One is gone');
    // A form opens, and a lock comes.
    notices.say(undefined);
    clear();
    await page.press('Undo');
    expect(undone).toEqual(['two']);
    notices.drop('two');
    await page.until('One is gone');
    expect(page.html()).toContain('One is gone');
    const isSame = notices.begin();
    expect(isSame()).toBe(true);
    clear('account');
    expect(isSame()).toBe(false);
    await page.fire('none', 'body');
    expect(page.html()).not.toContain('gone');
  } finally {
    tuturuuu.onClear = onClear;
    await page.end();
  }
});
