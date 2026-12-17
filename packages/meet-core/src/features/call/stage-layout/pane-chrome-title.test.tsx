// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { PaneChrome } from './pane-chrome';

afterEach(cleanup);

const noop = () => {};
/** The pane's title, and the header slot its activity fills. */
function mount({
  opened = null,
  tabs = ['tool:workspace-item'],
  switcher = false,
}: {
  opened?: string | null;
  tabs?: string[];
  switcher?: boolean;
}) {
  const onSlot = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <PaneChrome
        pane={{ kind: 'pane', id: 'p1', tabs, active: 'tool:workspace-item' }}
        meta={(id) => ({
          id,
          title: id === 'tool:workspace-item' ? 'Workspace' : 'Polls',
          icon: () => null,
        })}
        headerTitles={{ 'tool:workspace-item': opened }}
        style={{}}
        focused
        current
        hidden={false}
        maximized={false}
        reorderable={false}
        canMaximize
        onSlot={onSlot}
        onFocus={noop}
        onActivate={noop}
        onMove={noop}
        onMoveTab={noop}
        onSwap={noop}
        onToggleMaximize={noop}
        onClose={noop}
        onSwitcher={switcher ? noop : undefined}
      />
    </NextIntlClientProvider>
  );
  const slot: HTMLElement = onSlot.mock.calls[0]![1];
  return {
    slot: [...slot.classList],
    title: (role: 'heading' | 'button', name: string) => [
      ...screen.getByRole(role, { name }).classList,
    ],
  };
}

it("lets the name of what is open give way before the activity's actions", () => {
  const { slot, title } = mount({ opened: 'Weekly catch-up' });
  expect(title('heading', 'Weekly catch-up')).toContain('shrink-[999]');
  // Sized by its content, so the title is what shrinks first.
  expect(slot).toContain('flex-auto');
  expect(slot).not.toContain('flex-1');
});

it('leaves that name to screen readers in the narrowest pane', () => {
  const name = 'Weekly catch-up';
  expect(mount({ opened: name }).title('heading', name)).toContain(
    '@max-xs:sr-only'
  );
  cleanup();
  expect(mount({}).title('heading', 'Workspace')).not.toContain(
    '@max-xs:sr-only'
  );
});

it('does the same for the phone title that switches activities', () => {
  const { slot, title } = mount({ opened: 'Weekly catch-up', switcher: true });
  expect(title('button', 'Weekly catch-up')).toContain('shrink-[999]');
  expect(slot).toContain('flex-auto');
});

it.each([
  ["an activity's own name", {}],
  ['a row of tabs', { opened: 'Doc', tabs: ['tool:workspace-item', 'b'] }],
])('keeps the room of %s', (_what, options) => {
  expect(mount(options).slot).toContain('flex-1');
});
