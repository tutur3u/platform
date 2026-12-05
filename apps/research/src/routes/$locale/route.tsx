import {
  createFileRoute,
  notFound,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import {
  isResearchLocale,
  RESEARCH_BASE,
  RESEARCH_ORIGIN,
} from '../../../cloudflare/routing';
import { I18nProvider } from '../../i18n';

/**
 * Every Research page carries its locale. A path without one gets the
 * visitor's preferred locale in front, keeping the rest of the path and the
 * query, so `research.tuturuuu.com/<ws>/...` links keep working.
 */
export const Route = createFileRoute('/$locale')({
  beforeLoad: ({ params, context, location }) => {
    if (isResearchLocale(params.locale)) return { locale: params.locale };
    const rest = location.pathname.startsWith(RESEARCH_BASE)
      ? location.pathname.slice(RESEARCH_BASE.length)
      : location.pathname;
    if (rest.split('/').filter(Boolean).length > 4) throw notFound();
    const target = new URL(
      `${RESEARCH_BASE}/${context.preferredLocale}${rest}`,
      RESEARCH_ORIGIN
    );
    target.search = location.searchStr;
    throw redirect({ href: target.href });
  },
  component: LocaleLayout,
});

function LocaleLayout() {
  const { locale } = Route.useRouteContext();
  return (
    <I18nProvider locale={locale}>
      <Outlet />
    </I18nProvider>
  );
}
