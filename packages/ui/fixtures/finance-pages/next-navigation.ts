export * from '../docs-home/next-navigation';

// Each page has its own path, as in the app: Settings opens over the Overview,
// the one page without a layout eye button.
export function usePathname() {
  const page = new URLSearchParams(location.search).get('page') ?? 'categories';
  return page === 'overview' || page === 'settings' ? '/ws' : `/ws/${page}`;
}
