import { beforeEach, expect, it, vi } from 'vitest';

const rename = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api', () => ({ renameMeetCall: rename }));

import { createMeetingTitle } from './meeting-title-control';

/** Each save waits until the test answers it. */
let answers: { resolve: () => void; reject: () => void }[] = [];
beforeEach(() => {
  answers = [];
  rename.mockReset().mockImplementation(
    (_id: string, name: string) =>
      new Promise((resolve, reject) => {
        answers.push({
          resolve: () => resolve({ name }),
          reject: () => reject(new Error('offline')),
        });
      })
  );
});

const settled = () => new Promise((resolve) => setTimeout(resolve));
function confirm(control: ReturnType<typeof createMeetingTitle>, text: string) {
  control.edit({ text, selection: [text.length, text.length] });
  control.commit();
}

it('saves one title at a time and ends on the latest', async () => {
  const control = createMeetingTitle('Weekly', 'm');
  const saved = vi.fn();
  control.onSaved(saved);
  confirm(control, 'A');
  confirm(control, 'B');
  confirm(control, 'C');
  expect(rename.mock.calls).toEqual([['m', 'A']]);
  answers[0]?.resolve();
  await settled();
  expect(rename.mock.calls).toEqual([
    ['m', 'A'],
    ['m', 'C'],
  ]);
  expect(control.read().title).toBe('C');
  answers[1]?.resolve();
  await settled();
  expect(saved.mock.calls).toEqual([['A'], ['C']]);
  expect(control.read()).toEqual({ title: 'C', edit: null, failed: false });
});

it('still tries a newer title after an older save fails', async () => {
  const control = createMeetingTitle('Weekly', 'm');
  confirm(control, 'A');
  confirm(control, 'B');
  answers[0]?.reject();
  await settled();
  expect(control.read()).toMatchObject({ title: 'B', failed: false });
  answers[1]?.reject();
  await settled();
  expect(control.read()).toMatchObject({ title: 'Weekly', failed: true });
  control.acknowledgeFailure();
  expect(control.read().failed).toBe(false);
});

it('restores the stored title in a field focused again during a failed save', async () => {
  const control = createMeetingTitle('Weekly', 'm');
  confirm(control, 'A');
  control.edit({ text: 'A', selection: [1, 1] });
  answers[0]?.reject();
  await settled();
  expect(control.read()).toEqual({ title: 'Weekly', edit: null, failed: true });
  control.commit();
  expect(rename).toHaveBeenCalledOnce();
});

it('keeps newer text being typed when an older save fails', async () => {
  const control = createMeetingTitle('Weekly', 'm');
  confirm(control, 'A');
  control.edit({ text: 'A b', selection: [3, 3] });
  answers[0]?.reject();
  await settled();
  expect(control.read()).toMatchObject({
    title: 'Weekly',
    edit: { text: 'A b' },
  });
});

it('follows a title from the room unless one typed here is still unsaved', async () => {
  const control = createMeetingTitle('Weekly', 'm');
  control.edit({ text: 'Weekly', selection: [0, 0] });
  control.receive('Standup');
  // Leaving the untouched field does not undo the other rename.
  control.commit();
  expect(control.read().title).toBe('Standup');
  expect(rename).not.toHaveBeenCalled();
  confirm(control, 'Mine');
  control.receive('Retro');
  expect(control.read().title).toBe('Mine');
  answers[0]?.reject();
  await settled();
  expect(control.read().title).toBe('Retro');
});
