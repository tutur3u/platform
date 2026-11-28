// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WikiShareEntry } from './wiki-share-entry';

afterEach(() => vi.unstubAllGlobals());

describe('Wiki fragment entry', () => {
  it('clears the fragment before sending the capability in a JSON POST body', async () => {
    const token = 'a'.repeat(62);
    window.history.replaceState(null, '', `/en/wiki/s#${token}`);
    const fetchExchange = vi.fn(async (url: string, init: RequestInit) => {
      expect(window.location.hash).toBe('');
      expect(url).toBe(`${window.location.origin}/api/v1/wiki/share/exchange`);
      expect(init).toMatchObject({
        method: 'POST',
        body: JSON.stringify({ token, locale: 'en' }),
        credentials: 'same-origin',
        mode: 'cors',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
      });
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchExchange);

    const view = render(
      <WikiShareEntry locale="en" opening="Opening" unavailable="Unavailable" />
    );
    expect(await screen.findByText('Unavailable')).toBeVisible();
    expect(fetchExchange).toHaveBeenCalledTimes(1);
    expect(view.container.innerHTML).not.toContain(token);
  });
});
