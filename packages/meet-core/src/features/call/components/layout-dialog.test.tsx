// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import viMessages from '../../../../../../apps/meet/messages/vi.json';
import type { CallLayout } from './call-stage';
import { LayoutDialog } from './layout-dialog';
import { setTileDensity, useTileDensity } from './tile-density';

afterEach(() => {
  cleanup();
  setTileDensity('auto');
});

const call = messages.meet.call;

function Harness({
  initial = 'auto',
  onLayout = () => {},
}: {
  initial?: CallLayout;
  onLayout?: (layout: CallLayout) => void;
}) {
  const [layout, setLayout] = useState<CallLayout>(initial);
  const density = useTileDensity();
  return (
    <>
      <output data-testid="density">{density}</output>
      <LayoutDialog
        open
        onOpenChange={() => {}}
        layout={layout}
        setLayout={(next) => {
          onLayout(next);
          setLayout(next);
        }}
      />
    </>
  );
}

function renderDialog(props: Parameters<typeof Harness>[0] = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <Harness {...props} />
    </NextIntlClientProvider>
  );
  return within(screen.getByRole('dialog'));
}

const checked = (scope: ReturnType<typeof within>, name: string) =>
  scope.getByRole('radio', { name }).getAttribute('aria-checked');

it('offers tile size inside the Layout dialog and applies it to the stage', () => {
  const dialog = renderDialog();
  const sizes = within(
    dialog.getByRole('radiogroup', { name: call.tile_size })
  );
  expect(checked(sizes, call.tile_size_auto)).toBe('true');

  fireEvent.click(sizes.getByRole('radio', { name: call.tile_size_compact }));
  expect(checked(sizes, call.tile_size_compact)).toBe('true');
  expect(screen.getByTestId('density').textContent).toBe('compact');
});

it('applies a layout at once and keeps the dialog open for tile size', () => {
  const onLayout = vi.fn();
  const dialog = renderDialog({ onLayout });
  const layouts = within(dialog.getByRole('radiogroup', { name: call.layout }));
  fireEvent.click(layouts.getByRole('radio', { name: call.layout_grid }));
  expect(onLayout).toHaveBeenCalledWith('grid');
  expect(checked(layouts, call.layout_grid)).toBe('true');
  expect(screen.getByRole('dialog')).toBeTruthy();
});

it('leaves tile size unavailable in Spotlight, which ignores it', () => {
  const dialog = renderDialog({ initial: 'spotlight' });
  const sizes = within(
    dialog.getByRole('radiogroup', { name: call.tile_size })
  );
  const large = sizes.getByRole('radio', { name: call.tile_size_large });
  expect(large.hasAttribute('disabled')).toBe(true);
  fireEvent.click(large);
  expect(screen.getByTestId('density').textContent).toBe('auto');
});

it('names every tile size in Vietnamese', () => {
  for (const key of ['auto', 'large', 'compact'] as const)
    expect(viMessages.meet.call[`tile_size_${key}`]).toBeTruthy();
});
