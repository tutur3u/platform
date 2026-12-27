import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type {
  Deployment,
  Deployments,
  DeploymentsAsk,
} from '../../src/shared/team/deployments';
import type { TeamSwitch as State } from '../../src/shared/team/screens';
import { TeamSwitch, teamQuery } from '../src/ui/app/settings/team-switch';
import { en, vi } from '../src/ui/app/texts/team';
import { I18nProvider } from '../src/ui/i18n';
import { TeamTiles } from '../src/ui/routes/apps/team-tools';
import { DeploymentsView, tookText } from '../src/ui/routes/team/deployments';
import type { TeamView } from '../src/ui/routes/team/use-team';
import { pretendApp } from './pretend-app';

// The frame reads the address of its document when it is loaded.
Object.defineProperty(globalThis, 'location', {
  configurable: true,
  value: { hash: '' },
});
const { NoAccess, TryLater } = await import('../src/ui/routes/team');
Reflect.deleteProperty(globalThis, 'location');

pretendApp('team.deployments');

const draw = (ui: ReactNode, state?: State) => {
  const client = new QueryClient();
  if (state) client.setQueryData(teamQuery.queryKey, state);
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={client}>{ui}</QueryClientProvider>
    </I18nProvider>
  );
};
const ASKED: DeploymentsAsk = { go: 'first', status: null, place: null };
const row = (more: Partial<Deployment> = {}): Deployment => ({
  app: 'example-mail',
  place: 'production',
  status: 'ready',
  current: true,
  createdAt: 1_798_000_000_000,
  finishedAt: null,
  durationMs: 65_000,
  confirmedLiveAt: null,
  title: 'fix: an example',
  isHidden: false,
  author: 'example-person',
  ...more,
});
const list = (rows: Deployment[], more: Partial<Deployments> = {}) => ({
  state: 'shown' as const,
  value: {
    rows,
    matched: rows.length,
    hasNext: false,
    hasBack: false,
    isIncomplete: false,
    ...more,
  },
});
const screen = (view: TeamView<Deployments>) =>
  draw(<DeploymentsView view={view} asked={ASKED} onAsk={() => {}} />);

test('the switch names no screen, whatever it says', () => {
  const names = /deployment|health|infrastructure/i;
  for (const said of [null, 'no', 'later'] as const)
    for (const on of [true, false])
      for (const signedIn of [true, false]) {
        const html = draw(<TeamSwitch />, { signedIn, on, said });
        expect(html).toContain(en['team.switchHint']);
        expect(html).toContain(`aria-checked="${on}"`);
        expect(html).not.toMatch(names);
        if (!signedIn) expect(html).toContain(en['team.signIn']);
        else if (said) expect(html).toContain(en[`team.${said}`]);
      }
});

test('without a yes, Apps shows nothing at all', () => {
  expect(draw(<TeamTiles screens={[]} onOpen={() => {}} />)).toBe('');
  const html = draw(<TeamTiles screens={['deployments']} onOpen={() => {}} />);
  expect(html).toContain(en['team.deployments']);
  expect(html).toContain(en['team.title']);
});

test('a no gives no reason and no name', () => {
  const html = draw(<NoAccess />);
  expect(html).toContain(en['team.no']);
  expect(html).not.toContain(en['team.deployments']);
});

test('without an answer it says later, and not that there is no access', () => {
  const html = draw(<TryLater />);
  expect(html).toContain(en['team.laterHint']);
  expect(html).not.toContain(en['team.no']);
  expect(html).not.toContain(en['team.deployments']);
});

test('the list shows words of other people only as text', () => {
  const html = screen(
    list(
      [
        row({ title: '<img src=x onerror=alert(1)>' }),
        row({ title: null, isHidden: true, author: null, current: false }),
      ],
      { hasNext: true, isIncomplete: true }
    )
  );
  expect(html).not.toContain('<img');
  expect(html).toContain('&lt;img');
  expect(html).toContain(en['deployments.hidden']);
  expect(html).toContain(en['deployments.incomplete']);
  expect(html).toContain(en['deployments.live']);
  expect(html).not.toContain('<a ');
});

test('while it loads or fails, nothing of a list is there', () => {
  for (const state of ['loading', 'later'] as const) {
    const html = screen({ state });
    expect(html).not.toContain('<table');
    expect(html).toContain(
      en[state === 'loading' ? 'team.loading' : 'team.laterHint']
    );
  }
  expect(screen(list([]))).toContain(en['deployments.none']);
});

test('how long it took is short and right', () => {
  expect(tookText(65_000, 'en')).toBe('1 min 5 sec');
  expect(tookText(0, 'en')).toBe('0 sec');
  expect(tookText(3_600_000, 'en')).toBe('1 hr');
});

test('both languages say the same things', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
});
