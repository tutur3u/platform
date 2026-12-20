import { supportedLocales } from '@/i18n/routing';

export const PUBLIC_EXACT_PATHS: ReadonlySet<string> = new Set([
  '/integrations',
  // Worlds marketing page only; future /worlds/* app mounts stay gated.
  '/worlds',
]);

export const APP_PUBLIC_PATHS = [
  '/account/delete',
  '/invite',
  '/api/v1/email-appeals/confirm',
  '/api/v1/email-appeals/preview',
  '/api/v1/email-appeals/recipient',
  '/api/v1/webhooks/email/appeals',
  '/home',
  '/login',
  '/logout',
  '/pricing',
  '/roadmap',
  '/cite',
  '/pitch',
  '/portfolio',
  '/about',
  '/download',
  '/contact',
  '/socials',
  '/features',
  '/products',
  '/services',
  '/outsourcing',
  '/solutions',
  '/careers',
  '/partners',
  '/models',
  '/security',
  '/security/bug-bounty',
  '/contributors',
  '/blog',
  '/faq',
  '/legal',
  '/terms',
  '/privacy',
  '/community-guidelines',
  '/acceptable-use',
  '/branding',
  '/changelog',
  '/ai/chats',
  '/facebook-mockup',
  '/qr-generator',
  '/signup',
  '/documents',
  '/share',
  '/tools',
  '/ui',
  '/design',
  '/u',
  // Forms moved to forms.tuturuuu.com/f/<shareCode>. This path no longer
  // renders anything, but already-distributed links still arrive here and are
  // permanently redirected — it must stay public so anonymous respondents and
  // social crawlers are never bounced to /login first.
  '/shared/forms',
  '/meet',
  '/meet-together',
  '/women-in-tech',
  // Workshop pages render their own sign-in gate (content stays server-gated).
  '/workshops',
  '/wiki',
  '/vietnamese-womens-day',
  '/visualizations/horse-racing',
].reduce((acc: string[], path) => {
  // Add the original path
  acc.push(path);

  // Add localized paths
  const localizedPaths = supportedLocales.map((locale) => `/${locale}${path}`);
  acc.push(...localizedPaths);

  return acc;
}, []);
