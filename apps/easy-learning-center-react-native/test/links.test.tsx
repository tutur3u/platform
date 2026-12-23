// Synthetic accounts only. The contacts are the center's public ones.
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Linking, Share } from 'react-native';
import type { AuthFailure } from '../src/auth/auth-service';
import { supportedLanguages, translator } from '../src/l10n/strings';
import { FakeAuth, parent, renderApp } from './fakes';

const press = async (testID: string) =>
  fireEvent.press(await screen.findByTestId(testID));
const type = (testID: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(testID), text);

let openURL: jest.SpyInstance;
let share: jest.SpyInstance;
beforeEach(() => {
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  share = jest
    .spyOn(Share, 'share')
    .mockResolvedValue({ action: Share.sharedAction });
});
afterEach(() => {
  openURL.mockRestore();
  share.mockRestore();
});

describe('center contacts', () => {
  test.each(supportedLanguages)(
    'code sign-in shows them before and after sending (%s)',
    async (language) => {
      await renderApp({ language });
      const help = translator(language)('contactHelp');
      expect(screen.queryByText(help)).toBeNull();
      await press('switchMode');
      expect(screen.getByText(help)).toBeOnTheScreen();
      await type('emailField', 'unknown@example.test');
      await press('submitButton');
      expect(await screen.findByTestId('codeField')).toBeOnTheScreen();
      expect(screen.getByText(help)).toBeOnTheScreen();
    }
  );

  test.each(supportedLanguages)(
    'an unknown email stays on the email step with them (%s)',
    async (language) => {
      const auth = new FakeAuth();
      auth.nextResult = { status: 'failed', failure: 'accountNotFound' };
      await renderApp({ auth, language });
      await press('switchMode');
      await type('emailField', 'unknown@example.test');
      await press('submitButton');
      const t = translator(language);
      expect(
        await screen.findByText(t('emailNotRegistered'))
      ).toBeOnTheScreen();
      expect(screen.queryByTestId('codeField')).toBeNull();
      expect(screen.getByText(t('contactHelp'))).toBeOnTheScreen();
      expect(screen.getByTestId('contactPhone')).toBeOnTheScreen();
    }
  );

  test.each<[AuthFailure, boolean]>([
    ['invalidCredentials', true],
    ['offline', false],
    ['rateLimited', false],
    ['unknown', false],
  ])('password failure %s shows them: %s', async (failure, shown) => {
    const auth = new FakeAuth();
    auth.nextResult = { status: 'failed', failure };
    await renderApp({ auth });
    await type('emailField', 'unknown@example.test');
    await type('passwordField', 'pw');
    await press('submitButton');
    await waitFor(() =>
      expect(screen.getByTestId('submitButton')).toBeEnabled()
    );
    expect(screen.queryByTestId('contactEmail') !== null).toBe(shown);
  });

  test('open the mail and phone apps', async () => {
    await renderApp({});
    await press('switchMode');
    await press('contactEmail');
    await press('contactPhone');
    expect(openURL.mock.calls).toEqual([
      ['mailto:easycenter24ts@gmail.com'],
      ['tel:+84977183161'],
    ]);
    expect(share).not.toHaveBeenCalled();
  });

  test('are offered to copy or share when no app opens them', async () => {
    openURL.mockRejectedValue(new Error('no app'));
    await renderApp({});
    await press('switchMode');
    await press('contactPhone');
    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({ message: '0977183161' })
    );
  });
});

describe.each([
  ['en', 'https://tuturuuu.com'],
  ['vi', 'https://tuturuuu.com/vi'],
] as const)('privacy and terms in %s', (language, base) => {
  const urls = [[`${base}/privacy`], [`${base}/terms`]];

  test('open from sign-in', async () => {
    await renderApp({ language });
    await press('privacyLink');
    await press('termsLink');
    expect(openURL.mock.calls).toEqual(urls);
  });

  test('open from the account menu', async () => {
    await renderApp({ language, auth: new FakeAuth(parent) });
    await screen.findByText('Reading');
    await press('accountMenu');
    await press('privacyItem');
    await press('accountMenu');
    await press('termsItem');
    expect(openURL.mock.calls).toEqual(urls);
  });
});
