// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { PhoneSwitcher } from './phone-switcher';

afterEach(cleanup);

function Sheet({ onMinimize }: { onMinimize?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <PhoneSwitcher
        open={open}
        onOpenChange={setOpen}
        items={[{ id: 'a', title: 'a', icon: () => null }]}
        currentId="a"
        onSelect={() => undefined}
        onMinimize={onMinimize}
      />
    </NextIntlClientProvider>
  );
}
const minimize = () =>
  screen.queryByRole('button', { name: 'Minimize activities' });

it('minimizes once the sheet is gone', async () => {
  let sheetOpen: boolean | null = null;
  const onMinimize = vi.fn(() => {
    sheetOpen = screen.queryByRole('dialog') !== null;
  });
  render(<Sheet onMinimize={onMinimize} />);
  fireEvent.click(minimize()!);
  await vi.waitFor(() => expect(onMinimize).toHaveBeenCalledTimes(1));
  expect(sheetOpen).toBe(false);
});

it('offers no Minimize where the stage has none', () => {
  render(<Sheet />);
  expect(minimize()).toBeNull();
});
