import { fireEvent, render, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { reportId } from '../src/internal/family';
import { createPreview } from '../src/internal/preview';
import { App } from '../src/ui/app';
import { themes } from '../src/ui/theme';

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
  expect(screen.queryByTestId('demoNotice')).toBeNull();
  await press('accountMenu');
  expect(screen.getByText(/parent@example.test/)).toBeOnTheScreen();
  await press('signOutItem');
  await press('confirmSignOut');
  await screen.findByTestId('demoEnter');
  expect(await services.auth.accessToken()).toBeNull();
});
