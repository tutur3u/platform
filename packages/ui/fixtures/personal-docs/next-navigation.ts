// Fixture stand-in for next/navigation: the page reads the real URL and
// navigation reloads it, so list options round-trip through the address bar.
export class ReadonlyURLSearchParams extends URLSearchParams {}

export function useSearchParams() {
  return new ReadonlyURLSearchParams(location.search);
}

export function usePathname() {
  return '/personal/documents';
}

export function useParams() {
  return { wsId: 'personal' };
}

const go = (href: string) => {
  const query = href.includes('?') ? href.slice(href.indexOf('?')) : '';
  history.replaceState(null, '', `${location.pathname}${query}`);
  location.reload();
};

export function useRouter() {
  return {
    back() {},
    forward() {},
    refresh() {},
    prefetch() {},
    push: go,
    replace: go,
  };
}

export function notFound(): never {
  throw new Error('notFound');
}

export function redirect(): never {
  throw new Error('redirect');
}

export const permanentRedirect = redirect;
