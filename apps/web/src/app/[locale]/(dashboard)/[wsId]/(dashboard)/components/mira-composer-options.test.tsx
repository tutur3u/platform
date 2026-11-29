// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MiraComposerOptions } from './mira-composer-options';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

function open() {
  const trigger = screen.getByRole('button', { name: 'composer_options' });
  expect(trigger.className).toContain('size-11');
  fireEvent.click(trigger);
}

it('holds attachments, Live and the chat toolbar behind one "+"', () => {
  const openFilePicker = vi.fn();
  const startLive = vi.fn();
  render(
    <MiraComposerOptions
      composer={{ canAttach: true, openFilePicker }}
      live={(close) => (
        <button
          type="button"
          onClick={() => {
            close();
            startLive();
          }}
        >
          Live
        </button>
      )}
      toolbar={<button type="button">Model</button>}
    />
  );
  expect(screen.queryByRole('button', { name: 'Model' })).toBeNull();

  open();
  const attach = screen.getByRole('button', { name: 'attach_files' });
  expect(attach.className).toContain('min-h-11');
  expect(screen.getByRole('button', { name: 'Model' })).toBeVisible();
  fireEvent.click(attach);
  expect(openFilePicker).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Model' })).toBeNull();

  open();
  fireEvent.click(screen.getByRole('button', { name: 'Live' }));
  expect(startLive).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'Live' })).toBeNull();
});

it('disables attachments when the model or file limit forbids them', () => {
  render(
    <MiraComposerOptions
      composer={{ canAttach: false, openFilePicker: vi.fn() }}
      toolbar={null}
    />
  );
  open();
  expect(screen.getByRole('button', { name: 'attach_files' })).toBeDisabled();
});
