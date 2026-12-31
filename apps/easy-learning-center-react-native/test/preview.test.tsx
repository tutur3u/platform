import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { Share } from 'react-native';
import { invoiceId, reportId } from '../src/internal/family';
import { translator } from '../src/l10n/strings';
import { createPreview } from '../src/internal/preview';
import { App } from '../src/ui/app';
import { themes } from '../src/ui/theme';
import { measureTabs } from './fakes';

jest.mock('expo-secure-store', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(),
}));
const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const launch = async () => {
  const services = createPreview();
  await render(<App services={services} deviceLanguage="en" />);
  await screen.findByTestId('demoEnter');
  return services;
};

test('Settings remembers language and theme across a fresh offline launch', async () => {
  const saved = new Map<string, string>();
  jest
    .mocked(SecureStore.getItem)
    .mockImplementation((key) => saved.get(key) ?? null);
  jest.mocked(SecureStore.setItem).mockImplementation((key, value) => {
    saved.set(key, value);
  });
  await launch();
  expect(screen.queryByTestId('demoNotice')).toBeNull();
  await press('accountMenu');
  await press('language-vi');
  await press('theme-dark');
  expect(
    screen.getByText('Bản thử nghiệm • Dữ liệu giả lập')
  ).toBeOnTheScreen();
  await press('settingsBack');
  await screen.unmount();
  const services = await launch();
  expect(screen.queryByTestId('passwordField')).toBeNull();
  expect(screen.getByText('Xem gia đình mẫu')).toBeOnTheScreen();
  await press('accountMenu');
  expect(screen.getByTestId('settingsPage')).toHaveStyle({
    backgroundColor: themes.dark.colors.background,
  });
  expect(screen.getByTestId('language-vi')).toBeSelected();
  await press('demoSignIn');
  await screen.findByTestId('report-' + reportId);
  expect(screen.getByText('Con đọc tự tin.')).toBeOnTheScreen();
  expect(screen.queryByTestId('demoNotice')).toBeNull();
  await press('accountMenu');
  expect(screen.getByText(/parent@example.test/)).toBeOnTheScreen();
  await press('signOutItem');
  await press('confirmSignOut');
  await screen.findByTestId('demoEnter');
  expect(await services.auth.accessToken()).toBeNull();
});

test('the first screen says that everything is an example', async () => {
  jest.mocked(SecureStore.getItem).mockReturnValue(null);
  await launch();
  expect(screen.getByTestId('sampleNotice')).toHaveTextContent(
    'Everything here is an example. No real family is shown.'
  );
  await press('accountMenu');
  await press('language-vi');
  await press('settingsBack');
  expect(screen.getByTestId('sampleNotice')).toHaveTextContent(
    'Mọi thông tin ở đây đều là ví dụ, không phải của gia đình có thật.'
  );
});

test('the sample text follows a language change after entering', async () => {
  jest.mocked(SecureStore.getItem).mockReturnValue(null);
  await launch();
  await press('demoEnter');
  expect(await screen.findByText('Reads with confidence.')).toBeOnTheScreen();
  await press('accountMenu');
  await press('language-vi');
  await press('settingsBack');
  expect(await screen.findByText('Con đọc tự tin.')).toBeOnTheScreen();
});

test.each([
  ['en', 'Everything here is an example. No real family is shown.'],
  ['vi', 'Mọi thông tin ở đây đều là ví dụ, không phải của gia đình có thật.'],
] as const)(
  'a receipt shared from it in %s says that it is an example',
  async (...row) => {
    const [language, notice] = row;
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' });
    try {
      jest.mocked(SecureStore.getItem).mockReturnValue(null);
      await render(
        <App services={createPreview()} deviceLanguage={language} />
      );
      await press('demoEnter');
      await measureTabs();
      await press('tab-invoices');
      await press(`invoice-${invoiceId}`);
      await press('viewReceipt');
      await press('shareReceipt');
      const { message } = share.mock.calls[0]![0] as { message: string };
      const title = translator(language)('receiptTitle');
      expect(message.startsWith(`${notice}\n\n${title}\n`)).toBe(true);
    } finally {
      share.mockRestore();
    }
  }
);
