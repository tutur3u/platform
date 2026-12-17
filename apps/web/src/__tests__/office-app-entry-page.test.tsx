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
    });

    it('opens the default workspace without any Office flag', async () => {
      expect(await enter(app)).toEqual({
        redirect: `${prefix}/personal/office/${app}`,
      });
      expect(getFeatureFlag).not.toHaveBeenCalled();
    });

    it('offers every member workspace when there is no default', async () => {
      state.defaultWorkspace = null;
      const { html, redirect } = await enter(app);
      expect(redirect).toBeUndefined();
      expect(html).toContain(`${COPY[locale].choose} ${COPY[locale][app]}`);
      expect(html).toContain(`href="${prefix}/personal/office/${app}"`);
      expect(html).toContain(`href="${prefix}/team-id/office/${app}"`);
      expect(html).toContain(`href="${prefix}/archive-id/office/${app}"`);
      expect(html?.match(/<a /g)).toHaveLength(3);
      expect(getFeatureFlag).not.toHaveBeenCalled();
    });

    it('shows a localized unavailable state when the member has no workspace', async () => {
      state.defaultWorkspace = null;
      for (const workspaces of [[], null]) {
        state.workspaces = workspaces;
        const { html, redirect } = await enter(app);
        expect(redirect).toBeUndefined();
        expect(html).toContain(COPY[locale][app]);
        expect(html).toContain(COPY[locale].unavailable);
        expect(html).not.toContain('<a ');
      }
    });
  });
});
