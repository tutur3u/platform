// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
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

function mount(pane: ActivityPaneValue | null) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MeetToolProvider
        value={{ meetingId: 'm1', enabled: true, close: () => undefined }}
      >
        <ActivityPaneContext.Provider value={pane}>
          <MeetDocStage
            meetingId="m1"
            content={content}
            latest={content}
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

let slot: HTMLElement;
beforeEach(() => {
  slot = document.body.appendChild(document.createElement('div'));
  save
    .mockReset()
    .mockResolvedValue({ status: 'saved', updatedAt: '2026-12-17T00:01:00Z' });
});
afterEach(() => {
  cleanup();
  slot.remove();
});

it('shows saving and saved as one named icon in the pane header', async () => {
  mount({
    activityId: 'tool:workspace-item',
    title: 'Workspace',
    active: true,
    visible: true,
    sizeClass: 'wide',
    short: false,
    maximized: false,
    headerSlot: slot,
    toggleMaximize: () => undefined,
    close: () => undefined,
  });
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
