import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../messages/en.json';
import vi_ from '../../messages/vi.json';

type Workspace = { id: string; name: string; personal: boolean };

const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'vi',
  user: { id: 'user-1' } as { id: string } | null,
  defaultWorkspace: null as Workspace | null,
  workspaces: [] as Workspace[] | null,
  flags: {} as Record<string, string[]>,
}));
const getFeatureFlag = vi.hoisted(() =>
  vi.fn(
    async (wsId: string, flag: string) =>
      state.flags[wsId]?.includes(flag) ?? false
  )
);

const { Redirect } = vi.hoisted(() => ({
  Redirect: class Redirect extends Error {
    constructor(readonly href: string) {
      super('NEXT_REDIRECT');
    }
  },
}));

vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('next/navigation', async (load) => ({
  ...(await load<typeof import('next/navigation')>()),
  redirect: (href: string) => {
    throw new Redirect(href);
  },
}));
vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    prefetch: _prefetch,
    ...rest
  }: {
    href: string;
    children: ReactNode;
    prefetch?: boolean;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: string) => {
    const messages = (state.locale === 'vi' ? vi_ : en) as Record<
      string,
      unknown
    >;
    const scope = messages[namespace] as Record<string, unknown>;
    return (key: string, values: Record<string, string> = {}) => {
      const message = key
        .split('.')
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)[part],
          scope
        );
      if (typeof message !== 'string') throw new Error(`missing ${key}`);
      return message.replace(/\{(\w+)\}/g, (_, name: string) => {
        const value = values[name];
        if (value === undefined) throw new Error(`missing placeholder ${name}`);
        return value;
      });
    };
  },
}));
vi.mock('@tuturuuu/utils/user-helper', () => ({
  getCurrentUser: async () => state.user,
  getUserDefaultWorkspace: async () => state.defaultWorkspace,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getWorkspaces: async () => state.workspaces,
}));
vi.mock('@tuturuuu/utils/feature-flags/core', () => ({ getFeatureFlag }));

import { OfficeAppEntry } from '../app/[locale]/(dashboard)/_components/office-app-entry';

const personal = { id: 'personal-id', name: 'Ada', personal: true };
const team = { id: 'team-id', name: 'Product Team', personal: false };
const archive = { id: 'archive-id', name: 'Archive', personal: false };

async function enter(app: 'slides' | 'sheets') {
  try {
    const element = await OfficeAppEntry({
      app,
      params: Promise.resolve({ locale: state.locale }),
    });
    return { html: renderToStaticMarkup(element as ReactElement) };
  } catch (error) {
    if (error instanceof Redirect) return { redirect: error.href };
    throw error;
  }
}

const COPY = {
  en: {
    slides: 'Slides',
    sheets: 'Sheets',
    choose: 'Choose a workspace for',
    unavailable: 'isn’t available yet',
  },
  vi: {
    slides: 'Bài trình chiếu',
    sheets: 'Bảng tính',
    choose: 'Chọn không gian làm việc cho',
    unavailable: 'hiện chưa khả dụng',
  },
} as const;

beforeEach(() => {
  state.user = { id: 'user-1' };
  state.defaultWorkspace = personal;
  state.workspaces = [personal, team, archive];
  state.flags = {};
  getFeatureFlag.mockClear();
});

describe.each(['slides', 'sheets'] as const)('%s entry page', (app) => {
  const flag = app === 'slides' ? 'ENABLE_SLIDES' : 'ENABLE_SHEETS';
  const otherFlag = app === 'slides' ? 'ENABLE_SHEETS' : 'ENABLE_SLIDES';

  describe.each([
    ['en', ''],
    ['vi', '/vi'],
  ] as const)('%s', (locale, prefix) => {
    beforeEach(() => {
      state.locale = locale;
    });

    it('sends signed-out visitors to localized login', async () => {
      state.user = null;
      expect(await enter(app)).toEqual({
        redirect: `/login?nextUrl=${encodeURIComponent(`${prefix}/${app}`)}`,
      });
      expect(getFeatureFlag).not.toHaveBeenCalled();
    });

    it('opens the default workspace when it has the app', async () => {
      state.flags = { [personal.id]: [flag], [team.id]: [flag] };
      expect(await enter(app)).toEqual({
        redirect: `${prefix}/personal/office/${app}`,
      });
    });

    it('offers the enabled team when the personal default is off', async () => {
      state.flags = { [team.id]: [flag], [archive.id]: [otherFlag] };
      const { html, redirect } = await enter(app);
      expect(redirect).toBeUndefined();
      expect(html).toContain(`${COPY[locale].choose} ${COPY[locale][app]}`);
      expect(html).toContain(`href="${prefix}/team-id/office/${app}"`);
      expect(html).toContain('Product Team');
      expect(html).not.toContain('Archive');
      expect(html).not.toContain('/personal/office');
      expect(html?.match(/<a /g)).toHaveLength(1);
      expect(
        getFeatureFlag.mock.calls.every(([, checked]) => checked === flag)
      ).toBe(true);
      expect(
        [...new Set(getFeatureFlag.mock.calls.map(([id]) => id))].sort()
      ).toEqual([archive.id, personal.id, team.id].sort());
    });

    it('shows a localized unavailable state when no workspace qualifies', async () => {
      state.flags = { [personal.id]: [otherFlag], [team.id]: [otherFlag] };
      const { html, redirect } = await enter(app);
      expect(redirect).toBeUndefined();
      expect(html).toContain(COPY[locale][app]);
      expect(html).toContain(COPY[locale].unavailable);
      expect(html).not.toContain('<a ');
      expect(html).not.toContain('Product Team');
    });

    it('shows the unavailable state when the workspace list fails', async () => {
      state.workspaces = null;
      state.flags = { [team.id]: [flag] };
      const { html } = await enter(app);
      expect(html).toContain(COPY[locale].unavailable);
      expect(getFeatureFlag.mock.calls.map(([id]) => id)).toEqual([
        personal.id,
      ]);
    });
  });
});
