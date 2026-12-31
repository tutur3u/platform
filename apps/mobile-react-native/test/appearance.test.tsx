// Language and light or dark, kept on the phone.
// Synthetic fixtures only. No real people or accounts.
import { fireEvent, screen } from '@testing-library/react-native';
import {
  type AppearanceFile,
  AppearanceStore,
} from '../src/state/appearance-store';
import { AccountServer } from './account-settings-server';
import { FakeAuth, renderApp } from './fakes';

const asThePhone = { language: 'auto', theme: 'auto' };

function memory(text: string | null = null) {
  const file = {
    text,
    read: () => file.text,
    write: (next: string) => {
      file.text = next;
    },
  };
  return file;
}

test.each([
  null,
  '',
  '{"language":',
  'null',
  '[]',
  '"vi"',
  '{}',
  '{"language":"fr","theme":1}',
])('is as the phone when the file holds %j', (text) => {
  expect(new AppearanceStore(memory(text)).getSnapshot()).toEqual(asThePhone);
});

test('is as the phone when the file cannot be read, and can be chosen again', () => {
  const file = memory();
  const store = new AppearanceStore({
    read: () => {
      throw new Error('synthetic');
    },
    write: file.write,
  });
  expect(store.getSnapshot()).toEqual(asThePhone);
  expect(store.choose({ theme: 'dark' })).toBe(true);
  expect(new AppearanceStore(file).getSnapshot()).toEqual({
    language: 'auto',
    theme: 'dark',
  });
});

test('keeps the two values and nothing else', () => {
  const file = memory('{"language":"vi","theme":"light","other":"x"}');
  const store = new AppearanceStore(file);
  store.choose({ language: 'en' });
  expect(JSON.parse(file.text ?? '')).toEqual({
    language: 'en',
    theme: 'light',
  });
});

async function openSettings(appearance: AppearanceFile) {
  const auth = new FakeAuth({ id: 'user-1', email: 'p@example.test' });
  await renderApp({ auth, backend: new AccountServer(), appearance });
  await screen.findByText('Task t-mine');
  await fireEvent.press(screen.getByTestId('openAccount'));
  await fireEvent.press(screen.getByTestId('openSettings'));
}
const press = (id: string) => fireEvent.press(screen.getByTestId(id));

test('another language is used at once and stays', async () => {
  const file = memory();
  await openSettings(file);
  await press('setting-language');
  await press('choice-vi');
  expect(screen.getByText('Cài đặt')).toBeOnTheScreen();
  expect(new AppearanceStore(file).getSnapshot().language).toBe('vi');
});

test('nothing changes when the phone cannot keep the choice', async () => {
  await openSettings({
    read: () => null,
    write: () => {
      throw new Error('synthetic');
    },
  });
  await press('setting-language');
  await press('choice-vi');
  expect(screen.getByText(/could not keep the choice/)).toBeOnTheScreen();
  expect(screen.getAllByText('Settings').length).toBeGreaterThan(0);
});
