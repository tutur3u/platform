import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { CHILDREN_PATH } from '../src/data/parent-api';
import { supportedLanguages, translator } from '../src/l10n/strings';
import {
  childA,
  childB,
  childPath,
  childrenJson,
  detailJson,
  FakeAuth,
  FakeBackend,
  FakeChallenge,
  json,
  parent,
  renderApp,
  status,
  twoChildren,
} from './fakes';

/** Menus and dialogs mount through a portal, so their items arrive late. */
const press = async (testID: string) =>
  fireEvent.press(await screen.findByTestId(testID));
const pressText = (text: string) => fireEvent.press(screen.getByText(text));
const type = (testID: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(testID), text);
/** The tab bar takes touches once laid out, which Jest never does. */
async function pressTab(key: string) {
  await fireEvent(
    screen.getByTestId('bottom-navigation-bar-content'),
    'layout',
    { nativeEvent: { layout: { width: 390, height: 80 } } }
  );
  await press(`tab-${key}`);
}

describe('sign-in', () => {
  test('validates and signs in with password', async () => {
    const { auth } = await renderApp({});
    expect(screen.getByText('Parent sign in')).toBeOnTheScreen();
    await press('submitButton');
    expect(screen.getByText('Enter a valid email address.')).toBeOnTheScreen();
    await type('emailField', 'p@example.test');
    await type('passwordField', 'pw');
    await press('submitButton');
    expect(auth.calls).toEqual(['password:p@example.test']);
    expect(await screen.findByText('Reading')).toBeOnTheScreen();
  });

  test('email code flow and Vietnamese copy', async () => {
    const { auth } = await renderApp({ language: 'vi' });
    expect(screen.getByText('Đăng nhập phụ huynh')).toBeOnTheScreen();
    await pressText('Gửi mã đăng nhập qua email');
    await type('emailField', 'p@example.test');
    await press('submitButton');
    await type('codeField', '123456');
    await press('submitButton');
    expect(auth.calls).toEqual([
      'send:p@example.test',
      'verify:p@example.test:123456',
    ]);
    expect((await screen.findAllByText('Kết quả')).length).toBeGreaterThan(0);
  });

  test('rate limit shows a localized retry time', async () => {
    const auth = new FakeAuth();
    auth.nextResult = {
      status: 'failed',
      failure: 'rateLimited',
      retryAfter: 30,
    };
    await renderApp({ auth });
    await type('emailField', 'p@example.test');
    await type('passwordField', 'pw');
    await press('submitButton');
    expect(screen.getByText(/30 seconds/)).toBeOnTheScreen();
  });

  test('missing release config blocks sign-in', async () => {
    const { auth } = await renderApp({ missingConfig: ['API_BASE_URL'] });
    expect(screen.getByText(/API_BASE_URL/)).toBeOnTheScreen();
    expect(screen.getByTestId('submitButton')).toBeDisabled();
    await press('submitButton');
    expect(auth.calls).toEqual([]);
  });
});

describe('home', () => {
  test('tabs show results, grades, feedback and invoices', async () => {
    await renderApp({ auth: new FakeAuth(parent) });
    expect(await screen.findByText('Completed')).toBeOnTheScreen();
    expect(screen.queryByText('Writing')).toBeNull();
    await pressTab('grades');
    expect(screen.getByText('8/10')).toBeOnTheScreen();
    await pressTab('feedback');
    expect(screen.getByText('Good progress.')).toBeOnTheScreen();
    await pressTab('invoices');
    expect(screen.getByText('Partly paid')).toBeOnTheScreen();
  });

  test('child switcher replaces data and shows empty state', async () => {
    const { backend } = await renderApp({ auth: new FakeAuth(parent) });
    expect(await screen.findByText('Sam')).toBeOnTheScreen();
    await press('childSwitcher');
    await press(`child-${childB}`);
    expect(await screen.findByText('No results yet')).toBeOnTheScreen();
    expect(screen.queryByText('Reading')).toBeNull();
    expect(backend.requests.at(-1)?.path).toBe(childPath(childB));
  });

  test('no linked children shows guidance', async () => {
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () => json({ children: [] }),
    });
    await renderApp({ auth: new FakeAuth(parent), backend });
    expect(await screen.findByText('No linked children yet')).toBeOnTheScreen();
  });

  test('server error offers retry that recovers', async () => {
    let fail = true;
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () =>
        fail ? status(503) : json(childrenJson([childA])),
      [childPath(childA)]: () => json(detailJson(childA)),
    });
    await renderApp({ auth: new FakeAuth(parent), backend });
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
    fail = false;
    await pressText('Try again');
    expect(await screen.findByText('Reading')).toBeOnTheScreen();
  });

  test('revoked child (404) is dropped with a message', async () => {
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () => json(childrenJson([childA])),
      [childPath(childA)]: () => status(404),
    });
    await renderApp({ auth: new FakeAuth(parent), backend });
    expect(await screen.findByText(/no longer linked/)).toBeOnTheScreen();
    expect(screen.queryByText('Sam')).toBeNull();
  });

  test('retry after an unlinked only child shows no linked children', async () => {
    let linked = true;
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () => json(childrenJson(linked ? [childA] : [])),
      [childPath(childA)]: () => status(404),
    });
    await renderApp({ auth: new FakeAuth(parent), backend });
    await screen.findByText(/no longer linked/);
    linked = false;
    await pressText('Try again');
    expect(await screen.findByText('No linked children yet')).toBeOnTheScreen();
  });

  test('401 signs out and clears data', async () => {
    const backend = new FakeBackend({ [CHILDREN_PATH]: () => status(401) });
    const auth = new FakeAuth(parent);
    await renderApp({ auth, backend });
    expect(await screen.findByText('Parent sign in')).toBeOnTheScreen();
    expect(auth.signOuts).toBe(1);
  });

  test('sign out and a second account never see prior data', async () => {
    let second = false;
    const backend = new FakeBackend({
      [CHILDREN_PATH]: () => json(childrenJson([second ? childB : childA])),
      [childPath(childA)]: () => json(detailJson(childA)),
      [childPath(childB)]: () => json(detailJson(childB)),
    });
    const auth = new FakeAuth(parent);
    await renderApp({ auth, backend });
    await screen.findByText('Reading');
    await press('accountMenu');
    await press('signOutItem');
    await press('confirmSignOut');
    expect(auth.signOuts).toBe(1);
    expect(screen.queryByText('Reading')).toBeNull();

    second = true;
    await act(async () => {
      auth.emit({ id: 'parent-2', email: 'b@example.test' });
    });
    expect(await screen.findByText('Speaking')).toBeOnTheScreen();
    expect(screen.queryByText('Sam')).toBeNull();
  });

  test.each([
    [
      'the server did not confirm',
      'confirmsSignOut',
      /could not reach the server/,
    ],
    [
      'the device could not finish',
      'forgetsSession',
      /could not delete the saved/,
    ],
  ] as const)('a sign-out %s is explained', async (_name, part, message) => {
    const auth = new FakeAuth(parent);
    auth[part] = false;
    await renderApp({ auth });
    await screen.findByText('Reading');
    await press('accountMenu');
    await press('signOutItem');
    await press('confirmSignOut');
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(screen.queryByText('Reading')).toBeNull();

    // The next sign-in and a confirmed sign-out leave no old message.
    auth[part] = true;
    await act(async () => auth.emit(parent));
    await screen.findByText('Reading');
    await act(async () => auth.emit(null));
    expect(await screen.findByText('Parent sign in')).toBeOnTheScreen();
    expect(screen.queryByText(message)).toBeNull();
  });

  test('the account menu changes language', async () => {
    await renderApp({ auth: new FakeAuth(parent) });
    await screen.findByText('Reading');
    await press('accountMenu');
    expect(screen.getByLabelText('Show menu')).toBeOnTheScreen();
    expect(await screen.findByText(/parent@example.test/)).toBeOnTheScreen();
    await press('language-vi');
    expect(
      screen.getAllByText(translator('vi')('grades')).length
    ).toBeGreaterThan(0);
  });

  test('the account menu stays open when reopened while closing', async () => {
    await renderApp({ auth: new FakeAuth(parent) });
    await screen.findByText('Reading');
    jest.useFakeTimers();
    try {
      const tap = (testID: string) =>
        fireEvent.press(screen.getByTestId(testID));
      await tap('accountMenu');
      await tap('language-vi');
      await tap('accountMenu');
      await act(async () => jest.advanceTimersByTime(1000));
      expect(screen.getByTestId('language-en')).toBeOnTheScreen();
    } finally {
      jest.useRealTimers();
    }
  });

  test('Back closes the account menu without leaving the app', async () => {
    const handlers = new Set<
      Parameters<typeof BackHandler.addEventListener>[1]
    >();
    const listen = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_, handler) => {
        handlers.add(handler);
        return { remove: () => handlers.delete(handler) };
      });
    const pressBack = () =>
      [...handlers].reverse().some((handle) => handle({} as never));
    try {
      await renderApp({ auth: new FakeAuth(parent) });
      await screen.findByText('Reading');
      await press('accountMenu');
      await screen.findByTestId('language-vi');
      let handled = false;
      await act(async () => {
        handled = pressBack();
      });
      expect(handled).toBe(true);
      await waitFor(() =>
        expect(screen.queryByTestId('language-vi')).toBeNull()
      );
      expect(pressBack()).toBe(false);
    } finally {
      listen.mockRestore();
    }
  });
});

describe.each(supportedLanguages)('in %s', (language) => {
  const t = translator(language);

  test('long reports render whole, as plain text', async () => {
    const report = Array(6)
      .fill(
        language === 'vi'
          ? 'Em đọc lưu loát và hiểu ý chính.'
          : 'Reads fluently and identifies the main idea.'
      )
      .join('\n\n');
    const data = detailJson(childA);
    data.results = data.results.map((row, index) => ({
      ...row,
      result: index === 0 ? report : '<b>Next report</b>',
    }));
    const backend = twoChildren();
    backend.routes[childPath(childA)] = () => json(data);
    await renderApp({ auth: new FakeAuth(parent), backend, language });
    const body = await screen.findByText(report);
    expect(body.props.numberOfLines).toBeUndefined();
    expect(body.props.accessibilityLabel).toBe(`${t('result')}\n${report}`);
    expect(screen.getByText('<b>Next report</b>')).toBeOnTheScreen();
    await pressTab('grades');
    expect(screen.getByText('8/10')).toBeOnTheScreen();
  });

  test('incomplete invoices never imply no invoices', async () => {
    const backend = twoChildren();
    backend.routes[childPath(childA)] = () =>
      json({ ...detailJson(childA), invoicesIncomplete: true });
    backend.routes[childPath(childB)] = () =>
      json({
        ...detailJson(childB, { empty: true }),
        invoicesIncomplete: true,
      });
    await renderApp({ auth: new FakeAuth(parent), backend, language });
    await screen.findByText('Completed');
    const notice = t('invoicesIncomplete');
    expect(screen.queryByText(notice, { exact: false })).toBeNull();
    await pressTab('invoices');
    expect(screen.getByText(notice, { exact: false })).toBeOnTheScreen();
    expect(screen.getByText(t('partial'))).toBeOnTheScreen();
    await press('childSwitcher');
    await press(`child-${childB}`);
    expect(await screen.findByText(notice)).toBeOnTheScreen();
    expect(screen.getByText(t('checkInvoices'))).toBeOnTheScreen();
    expect(screen.queryByText(t('noInvoices'))).toBeNull();
    expect(screen.queryByText(t('partial'))).toBeNull();
  });

  test('a refused read recovers by hand and keeps its body private', async () => {
    const path = language === 'vi' ? CHILDREN_PATH : childPath(childA);
    const backend = twoChildren();
    const success = backend.routes[path];
    if (!success) throw new Error('missing route');
    backend.routes[path] = () =>
      status(language === 'vi' ? 400 : 403, 'private details');
    const auth = new FakeAuth(parent);
    const challenge = new FakeChallenge();
    await renderApp({ auth, backend, challenge, language });
    expect(await screen.findByText(t('retryAccess'))).toBeOnTheScreen();
    expect(screen.queryByText(/private details/)).toBeNull();
    const reads = () => backend.requests.filter((r) => r.path === path).length;
    expect(reads()).toBe(1);
    await pressText(t('signOut'));
    await press('cancelSignOut');
    expect(auth.signOuts).toBe(0);
    backend.routes[path] = success;
    await pressText(t('retry'));
    expect(await screen.findByText('Reading')).toBeOnTheScreen();
    expect(reads()).toBe(2);
    expect(challenge.issued).toBe(0);
  });
});
