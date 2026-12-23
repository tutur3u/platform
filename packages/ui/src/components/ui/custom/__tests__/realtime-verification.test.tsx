import { cleanup, render } from '@testing-library/react';
import { TURNSTILE_WIDGET_SCRIPT_URL } from '@tuturuuu/cloudflare/turnstile/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RealtimeVerificationChallenge } from '../realtime-verification';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  document.head.innerHTML = '';
});

it('loads the script from the address that pages admit', () => {
  vi.stubEnv('NEXT_PUBLIC_TURNSTILE_SITE_KEY', 'site-key');

  render(<RealtimeVerificationChallenge onToken={() => {}} />);

  expect(
    [...document.head.querySelectorAll('script')].map(({ src }) => src)
  ).toEqual([TURNSTILE_WIDGET_SCRIPT_URL]);
});
