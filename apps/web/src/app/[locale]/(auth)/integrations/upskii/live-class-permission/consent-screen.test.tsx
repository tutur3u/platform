// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../messages/en.json';
import vi_ from '../../../../../../../messages/vi.json';
import { countdownLabel, UPSKII_RETURN_URL } from './consent-model';
import { ConsentScreen, ConsentSkeleton } from './consent-screen';
import { ACCOUNT, copyFor, LINK_ID } from './consent-test-fixtures';

vi.mock('./actions', () => ({ setUpskiiLiveClassPermission: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const copy = copyFor();
const switchHref = '/login?multiAccount=true';

describe('ConsentScreen', () => {
  it('explains an inactive link and offers a way back and another account', () => {
    render(
      <ConsentScreen
        copy={copy}
        locale="en"
        switchHref={switchHref}
        view={{ kind: 'not-linked', account: ACCOUNT }}
      />
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.notLinkedTitle
    );
    expect(screen.getByText(copy.notLinkedDescription)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: copy.switchAccount })
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: copy.back })).toHaveAttribute(
      'href',
      UPSKII_RETURN_URL.cancelled
    );
    expect(screen.queryByRole('button', { name: copy.allow })).toBeNull();
  });

  it('shows no account row for a signed-out visit without a link', () => {
    render(
      <ConsentScreen
        copy={copy}
        locale="en"
        switchHref={switchHref}
        view={{ kind: 'not-linked', account: null }}
      />
    );
    expect(screen.queryByText(copy.signedInAs)).toBeNull();
  });

  it('offers no Allow when the account cannot host Meet', () => {
    render(
      <ConsentScreen
        copy={copy}
        locale="en"
        switchHref={switchHref}
        view={{
          kind: 'hosting-unavailable',
          account: ACCOUNT,
          upskiiEmail: 'mai@upskii.example',
        }}
      />
    );
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      copy.hostingTitle
    );
    expect(screen.queryByRole('button', { name: copy.allow })).toBeNull();
    expect(
      screen.getByRole('link', { name: copy.switchAccount })
    ).toBeInTheDocument();
  });

  it.each(['needs-grant', 'granted'] as const)(
    'renders the decision card for %s',
    (kind) => {
      render(
        <ConsentScreen
          copy={copy}
          locale="en"
          switchHref={switchHref}
          view={{
            kind,
            account: ACCOUNT,
            linkId: LINK_ID,
            upskiiEmail: null,
          }}
        />
      );
      expect(
        screen.getByRole('button', {
          name: kind === 'granted' ? copy.revoke : copy.allow,
        })
      ).toBeInTheDocument();
    }
  );

  it('announces the loading skeleton', () => {
    render(<ConsentSkeleton label={copy.loading} />);
    expect(screen.getByRole('status')).toHaveTextContent(copy.loading);
  });
});

describe('consent copy', () => {
  it('has the same keys in English and Vietnamese', () => {
    expect(Object.keys(vi_['upskii-live-class-permission']).sort()).toEqual(
      Object.keys(en['upskii-live-class-permission']).sort()
    );
  });

  it.each(['en', 'vi'] as const)('resolves every %s string', (locale) => {
    const resolved = copyFor(locale);
    const strings = Object.entries(resolved).flatMap(
      ([key, value]): [string, string][] =>
        typeof value === 'string'
          ? [[key, value]]
          : Object.values(value).map((item): [string, string] => [
              key,
              String(item),
            ])
    );
    for (const [key, value] of strings) expect(value.trim(), key).not.toBe('');
    expect(resolved.upskiiAccount).toContain('mai@upskii.example');
    expect(copyFor(locale, null).upskiiAccount).toBe('');
  });

  it('pluralizes the countdown', () => {
    expect(countdownLabel(copy.countdown, 'en', 1)).toBe(
      'Returning to Upskii in 1 second'
    );
    expect(countdownLabel(copy.countdown, 'en', 5)).toBe(
      'Returning to Upskii in 5 seconds'
    );
    expect(countdownLabel(copyFor('vi').countdown, 'vi', 3)).toBe(
      'Đang quay lại Upskii sau 3 giây'
    );
  });
});
