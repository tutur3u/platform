// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  ActivityPaneContext,
  type ActivityPaneValue,
} from '../stage-layout/activity-pane-context';
import { MeetToolProvider } from '../tools/context';
import { MeetDocStage } from './meet-doc-stage';

const save = vi.hoisted(() => vi.fn());
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  saveMeetWorkspaceItemContent: save,
}));
const docsRoom = vi.hoisted(() => ({ current: null as object | null }));
vi.mock('./use-meet-docs-room', () => ({
  useMeetDocsRoom: () => docsRoom.current,
}));
vi.mock('@tuturuuu/ui/text-editor/editor', () => ({
  RichTextEditor: ({ onChange }: { onChange?: (next: object) => void }) => (
    <button
      type="button"
      onClick={() => onChange?.({ type: 'doc', content: [] })}
    >
      Type
    </button>
  ),
}));

const t = messages.meet.call.workspace_items.stage;
const content: ComponentProps<typeof MeetDocStage>['content'] = {
  app: 'docs',
  itemKind: 'doc',
  instanceId: 'i1',
  wsId: 'ws',
  itemId: 'd1',
  title: 'Notes',
  href: '',
  personal: false,
  access: { canEdit: true } as ComponentProps<
    typeof MeetDocStage
  >['content']['access'],
  realtime: false,
  document: {
    id: 'd1',
    name: 'Notes',
    content: null,
    isPublic: false,
    updatedAt: '2026-12-17T00:00:00.000Z',
  },
};

function mount(pane: ActivityPaneValue | null, shown = content) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetToolProvider
        value={{ meetingId: 'm1', enabled: true, close: () => undefined }}
      >
        <ActivityPaneContext.Provider value={pane}>
          <MeetDocStage
            meetingId="m1"
            content={shown}
            latest={shown}
            onReload={() => undefined}
          />
        </ActivityPaneContext.Provider>
      </MeetToolProvider>
    </NextIntlClientProvider>
  );
}
const type = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Type' }));
const status = (label: string) =>
  screen.findByText(
    label,
    { selector: '[role="status"] *' },
    { timeout: 3000 }
  );

// The warning follows the indicator in a passive effect, which can run after
// the indicator's text is already in the DOM.
const settled = (setUnsaved: ReturnType<typeof vi.fn>, unsaved: boolean) =>
  waitFor(() => expect(setUnsaved).toHaveBeenLastCalledWith(unsaved), {
    timeout: 3000,
  });

let slot: HTMLElement;
const pane = (setUnsaved?: (unsaved: boolean) => void): ActivityPaneValue => ({
  activityId: 'tool:workspace-item',
  title: 'Workspace',
  active: true,
  visible: true,
  sizeClass: 'wide',
  short: false,
  maximized: false,
  headerSlot: slot,
  setUnsaved,
  toggleMaximize: () => undefined,
  close: () => undefined,
});
beforeEach(() => {
  slot = document.body.appendChild(document.createElement('div'));
  save
    .mockReset()
    .mockResolvedValue({ status: 'saved', updatedAt: '2026-12-17T00:01:00Z' });
});
afterEach(() => {
  cleanup();
  docsRoom.current = null;
  slot.remove();
});

it('shows saving and saved as one named icon in the pane header', async () => {
  mount(pane());
  expect(within(slot).queryByRole('status')).toBeNull();
  type();
  expect(slot.contains(await status(t.saving))).toBe(true);
  const saved = await status(t.saved);
  expect(slot.contains(saved)).toBe(true);
  // The word is for screen readers and the tooltip; sighted users see an icon.
  expect(saved.className).toContain('sr-only');
  const indicator = within(slot).getByRole('status');
  expect(indicator.getAttribute('title')).toBe(t.saved);
  expect(indicator.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
  expect(screen.getAllByRole('status')).toHaveLength(1);
});

it('keeps the indicator beside the document outside a pane', async () => {
  mount(null);
  type();
  const saved = await status(t.saved);
  expect(saved.closest('[data-activity-flush]')).toBeTruthy();
});

it('warns from a failed save until one succeeds, also while typing on', async () => {
  const setUnsaved = vi.fn();
  let settle: (failed: boolean) => void = () => undefined;
  save.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        settle = (failed) =>
          failed
            ? reject(new Error('offline'))
            : resolve({ status: 'saved', updatedAt: '2026-12-17T00:01:00Z' });
      })
  );
  const retry = () =>
    screen.findByRole('button', { name: t.retry_save }, { timeout: 3000 });
  mount(pane(setUnsaved));
  type();
  // A draft still waiting is saved on the way out, so it needs no warning.
  expect(setUnsaved).not.toHaveBeenCalled();
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 3000 });
  settle(true);
  await retry();
  await settled(setUnsaved, true);
  // Typing on, and the save it starts, store nothing yet.
  type();
  await status(t.saving);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(setUnsaved).toHaveBeenLastCalledWith(true);
  settle(true);
  fireEvent.click(await retry());
  expect(setUnsaved).toHaveBeenLastCalledWith(true);
  settle(false);
  await status(t.saved);
  await settled(setUnsaved, false);
  // Raised once at the first failure and cleared only by the success.
  expect(setUnsaved.mock.calls).toEqual([[true], [false]]);
});

it.each([
  // Sent as soon as the room takes them, so no warning.
  ['sending', true, true, false],
  ['offline', true, true, true],
  ['unavailable', true, true, true],
  ['offline', false, true, false],
  // A viewer has no edits of their own to lose.
  ['offline', true, false, false],
])(
  'a live Doc that is %s (unsent: %s, can edit: %s) has edits to lose: %s',
  (status, unsent, canEdit, unsaved) => {
    docsRoom.current = {
      provider: { doc: {} },
      user: { id: 'self', color: 'var(--primary)' },
      loaded: true,
      status,
      unsent,
    };
    const setUnsaved = vi.fn();
    mount(pane(setUnsaved), {
      ...content,
      realtime: true,
      access: { ...content.access, canEdit },
    });
    expect(setUnsaved.mock.calls.some(([value]) => value === true)).toBe(
      unsaved
    );
  }
);
