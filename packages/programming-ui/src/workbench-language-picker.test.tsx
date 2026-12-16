// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../apps/meet/messages/en.json';
import { WorkbenchLanguagePicker } from './workbench-language-picker';

afterEach(cleanup);
const t = messages.programmingPlayground;
const languages = ['python', 'javascript', 'typescript', 'go', 'rust'] as const;
function mount(onChange?: (value: string) => void, pending = false) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <WorkbenchLanguagePicker
        language="python"
        languages={languages}
        onChange={onChange}
        pending={pending}
      />
    </NextIntlClientProvider>
  );
}
const trigger = () =>
  screen.getByRole('button', { name: `${t.language}: Python` });

it('offers every runtime from one dropdown and ignores the current one', () => {
  const onChange = vi.fn();
  mount(onChange);
  fireEvent.keyDown(trigger(), { key: 'Enter' });
  const options = screen.getAllByRole('menuitemradio');
  expect(options.map((option) => option.textContent)).toEqual([
    'Python',
    'JavaScript',
    'TypeScript',
    'Go',
    'Rust',
  ]);
  expect(options[0]!.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(options[0]!);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger(), { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Rust' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith('rust');
});

it('holds the dropdown while a switch is in flight', () => {
  mount(vi.fn(), true);
  expect(trigger().hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('status').textContent).toBe(t.switchingLanguage);
});

it('shows plain text to people who cannot switch the runtime', () => {
  mount();
  expect(screen.queryByRole('button')).toBeNull();
  const label = screen.getByTitle(t.languageHostOnly);
  expect(label.textContent).toBe(`${t.language}: Python`);
  expect(label.getAttribute('data-language')).toBe('python');
});
