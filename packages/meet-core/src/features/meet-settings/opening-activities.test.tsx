// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../apps/meet/messages/en.json';
import { ActivityRules } from './sections/activities';
import { SettingSourceProvider } from './setting-source';
import { meetingSettingValues } from './setting-values';
import { control, copy, Providers, stubBrowser } from './settings-test-kit';

const ux = vi.hoisted(() => ({ v2: true }));
vi.mock('../call/prejoin/prejoin-context', () => ({
  useMeetUxV2: () => ux.v2,
}));

vi.mock('next-intl/navigation', () => ({ createNavigation: () => ({}) }));

const { call } = messages.meet;
const { merged } = call.activities;

beforeEach(stubBrowser);
afterEach(() => {
  cleanup();
  ux.v2 = true;
});

function mount(defaultActivity?: string) {
  const save = vi.fn();
  render(
    <SettingSourceProvider
      noticeId="notice"
      settings={['defaultActivity']}
      source={{
        scope: 'meeting',
        status: 'ready',
        values: meetingSettingValues({ defaultActivity }, 100),
        reason: () => null,
        supports: () => true,
        save,
        retry: vi.fn(),
      }}
    >
      <ActivityRules />
    </SettingSourceProvider>,
    { wrapper: Providers }
  );
  return {
    save,
    select: control(copy.fields.defaultActivity, 'combobox'),
  };
}

it('offers the pen board and private timer under their merged names', async () => {
  const { save, select } = mount();
  fireEvent.keyDown(select, { key: 'ArrowDown' });
  const options = await screen.findAllByRole('option');
  const names = options.map((option) => option.textContent);
  expect(names).toContain(merged.timer);
  expect(names).not.toContain(call.live_activities.penboard.title);
  expect(names).not.toContain(call.tools.timer.title);
  fireEvent.click(options[names.indexOf(merged.whiteboard)]!);
  // The room keeps accepting the stored pen board id.
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith({
      defaultActivity: 'tool:pen-whiteboard',
    })
  );
});

it('shows a stored pen board under the merged name', () => {
  expect(mount('tool:pen-whiteboard').select.textContent).toContain(
    merged.whiteboard
  );
});

it('keeps the older names without the redesigned call', () => {
  ux.v2 = false;
  expect(mount('tool:pen-whiteboard').select.textContent).toContain(
    call.live_activities.penboard.title
  );
});
