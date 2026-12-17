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
  minimize = false,
}: {
  opened?: string | null;
  tabs?: string[];
  switcher?: boolean;
  minimize?: boolean;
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
        onMinimize={minimize ? noop : undefined}
        presence={[{ userId: 'u1', displayName: 'An' }]}
      />
    </NextIntlClientProvider>
  );
  const slot: HTMLElement = onSlot.mock.calls[0]![1];
  return {
    slot: [...slot.classList],
    /** What shrinks in the header row: the title, or the box that clips it. */
    title: (role: 'heading' | 'button', name: string) => {
      let element: Element = screen.getByRole(role, { name });
      while (element.parentElement!.tagName !== 'HEADER')
        element = element.parentElement!;
      return [...element.classList];
    },
    avatars: [...screen.getByRole('list').classList],
    minimize: screen.queryByRole('button', { name: 'Minimize activities' }),
  };
}

it("lets the name of what is open give way before the activity's actions", () => {
  const { slot, title } = mount({ opened: 'Weekly catch-up' });
  expect(title('heading', 'Weekly catch-up')).toContain('shrink-[999]');
  // Sized by its content, so the title is what shrinks first.
  expect(slot).toContain('flex-auto');
  expect(slot).not.toContain('flex-1');
});

it('asks for enough room to show a short name', () => {
  // Narrower than its basis, the name would wrap out of sight at every width.
  mount({ opened: 'Doc' });
  const heading = screen.getByRole('heading', { name: 'Doc' });
  expect([...heading.classList]).toEqual(
    expect.arrayContaining(['basis-12', 'before:block', 'before:w-12'])
  );
  // What holds the first line takes none of that room.
  expect([...heading.parentElement!.classList]).toContain('before:w-0');
  cleanup();
  mount({ opened: 'Doc', switcher: true });
  const name = screen.getByText('Doc');
  expect([...name.classList]).toEqual(
    expect.arrayContaining(['basis-6', 'before:block', 'before:w-6'])
  );
  expect([...name.parentElement!.classList]).toContain('before:w-0');
});

it('drops the avatars before any action in a narrow pane', () => {
  expect(mount({ opened: 'Weekly catch-up' }).avatars).toContain(
    '@max-2xl:hidden'
  );
  cleanup();
  expect(mount({}).avatars).not.toContain('@max-2xl:hidden');
});

it('leaves Minimize to the switcher only where the switcher offers it', () => {
  const opened = 'Weekly catch-up';
  expect(
    mount({ opened, minimize: true, switcher: true }).minimize?.className
  ).toContain('@max-md:hidden');
  cleanup();
  expect(mount({ opened, minimize: true }).minimize?.className).not.toContain(
    '@max-md:hidden'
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
