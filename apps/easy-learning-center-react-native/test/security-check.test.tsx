// Synthetic fixtures only. No real security check keys or tokens.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PaperProvider } from 'react-native-paper';
import { TurnstileChallenge } from '../src/auth/security-check';
import {
  isAllowedNavigation,
  parseWidgetMessage,
  turnstilePage,
} from '../src/auth/turnstile-page';
import { StringsProvider } from '../src/l10n/context';
import type { Language } from '../src/l10n/strings';
import { SecurityCheckHost } from '../src/ui/security-check-host';

const config = {
  siteKey: 'synthetic-site-key',
  baseUrl: 'https://check.example.test',
};

const message = (value: object) => ({
  nativeEvent: { data: JSON.stringify(value) },
});
const report = (value: object) =>
  fireEvent(widget(), 'message', message(value));
const widget = () =>
  screen.getByTestId('turnstile', { includeHiddenElements: true });

/** Starts a check; by default the background solve fails into the dialog. */
async function open({ language = 'en' as Language, dialog = true } = {}) {
  const challenge = new TurnstileChallenge(config);
  await render(
    <PaperProvider>
      <StringsProvider language={language}>
        <SecurityCheckHost challenge={challenge} />
      </StringsProvider>
    </PaperProvider>
  );
  const abort = new AbortController();
  let result: Promise<string | null> = Promise.resolve(null);
  await act(async () => {
    result = challenge.obtain(abort.signal);
  });
  if (dialog) await report({ type: 'failure' });
  return { challenge, abort, result };
}

test('background solve skips the dialog', async () => {
  const { result } = await open({ dialog: false });
  expect(screen.queryByText('Security check')).toBeNull();
  await report({ type: 'token', token: 'quiet' });
  expect(await result).toBe('quiet');
  expect(
    screen.queryByTestId('turnstile', { includeHiddenElements: true })
  ).toBeNull();
});

test('retry replaces the failed widget with a new one', async () => {
  const { challenge, result } = await open();
  expect(screen.getByText('Security check')).toBeOnTheScreen();
  const failedState = challenge.getSnapshot();
  await report({ type: 'failure' });
  expect(screen.getByText(/could not finish/)).toBeOnTheScreen();
  await fireEvent.press(screen.getByTestId('securityCheckRetry'));
  expect(challenge.getSnapshot()).not.toEqual(failedState);
  expect(screen.queryByText(/could not finish/)).toBeNull();
  await report({ type: 'token', token: 'after-retry' });
  expect(await result).toBe('after-retry');
});

test('cancel button and abort both yield no token', async () => {
  const first = await open();
  await fireEvent.press(screen.getByTestId('securityCheckCancel'));
  expect(await first.result).toBeNull();
  await screen.unmount();

  const second = await open();
  await act(async () => second.abort.abort());
  expect(await second.result).toBeNull();
  expect(second.challenge.getSnapshot().phase).toBe('idle');
});

test('dialog is localized in Vietnamese', async () => {
  const { result } = await open({ language: 'vi' });
  expect(screen.getByText('Kiểm tra bảo mật')).toBeOnTheScreen();
  await fireEvent.press(screen.getByText('Hủy'));
  expect(await result).toBeNull();
});

test('a token from a replaced or cancelled widget is dropped', async () => {
  const challenge = new TurnstileChallenge(config);
  const attempt = () => {
    const state = challenge.getSnapshot();
    if (state.phase === 'idle') throw new Error('not started');
    return state.attempt;
  };
  const abort = new AbortController();
  const pending = challenge.obtain(abort.signal);
  challenge.onFailure(attempt());
  await Promise.resolve();
  await Promise.resolve();
  const replaced = attempt();
  challenge.retry();
  challenge.onToken(replaced, 'stale-token');
  expect(challenge.getSnapshot().phase).toBe('dialog');
  const last = attempt();
  abort.abort();
  challenge.onToken(last, 'late-token');
  expect(await pending).toBeNull();
});

test('a newer request replaces an unfinished one', async () => {
  const challenge = new TurnstileChallenge(config);
  const older = challenge.obtain(new AbortController().signal);
  const newer = challenge.obtain(new AbortController().signal);
  expect(await older).toBeNull();
  const state = challenge.getSnapshot();
  if (state.phase !== 'background') throw new Error('newer check was lost');
  challenge.onToken(state.attempt, 'for-newer');
  expect(await newer).toBe('for-newer');
});

test('an unanswered check ends without a token', async () => {
  const challenge = new TurnstileChallenge(config, {
    backgroundMs: 1,
    dialogMs: 1,
  });
  expect(await challenge.obtain(new AbortController().signal)).toBeNull();
});

test('the widget page cannot be escaped or leave its origins', () => {
  const page = turnstilePage({
    siteKey: '</script><script>alert(1)</script>',
    theme: 'light',
    size: 'flexible',
    hidden: true,
  });
  expect(page).not.toContain('<script>alert');
  const allowed = (url: string) => isAllowedNavigation(url, config.baseUrl);
  expect(allowed('https://check.example.test/')).toBe(true);
  expect(allowed('https://challenges.cloudflare.com/x')).toBe(true);
  expect(allowed('about:blank')).toBe(true);
  for (const url of [
    'https://check.example.test.evil.test/',
    'https://check.example.test@evil.test/',
    'http://check.example.test/',
    'https://evil.test/',
    'intent://x',
    'javascript:alert(1)',
    'file:///etc/hosts',
  ]) {
    expect(allowed(url)).toBe(false);
  }
  expect(parseWidgetMessage('{"type":"token"}')).toBeNull();
  expect(parseWidgetMessage('not json')).toBeNull();
});
